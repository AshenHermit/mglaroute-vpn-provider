"""Tests for .github/workflows/pr-checks.yml — run: python scripts/pr-checks-workflow.test.py"""
import pathlib
import unittest

import yaml

ROOT = pathlib.Path(__file__).resolve().parent.parent
WF = ROOT / '.github' / 'workflows' / 'pr-checks.yml'


def load_workflow():
    with WF.open(encoding='utf-8') as handle:
        return yaml.safe_load(handle)


def run_commands(job):
    return [step.get('run') or '' for step in job['steps']]


class PrChecksWorkflowTest(unittest.TestCase):
    def test_triggers_and_guards(self):
        data = load_workflow()
        # PyYAML 1.1 parses the top-level `on` key as boolean True.
        triggers = data.get(True, data.get('on'))
        self.assertEqual(triggers['pull_request']['branches'], ['main'])
        self.assertIn('workflow_dispatch', triggers)
        self.assertEqual(data['permissions'], {'contents': 'read'})
        self.assertEqual(
            data['concurrency']['cancel-in-progress'], True)
        self.assertIn('pr-checks-', data['concurrency']['group'])

    def test_backend_tests_job(self):
        jobs = load_workflow()['jobs']
        self.assertIn('backend-tests', jobs)
        commands = '\n'.join(run_commands(jobs['backend-tests']))
        self.assertIn('pnpm install --frozen-lockfile', commands)
        self.assertIn(
            'pnpm --filter mglaroute-vpn-server-backend test', commands)
        self.assertIn(
            'pnpm --filter mglaroute-vpn-server-backend test:xray', commands)
        self.assertIn('node --test scripts/dev.test.mjs', commands)

    def test_frontend_job(self):
        jobs = load_workflow()['jobs']
        self.assertIn('frontend', jobs)
        commands = '\n'.join(run_commands(jobs['frontend']))
        self.assertIn(
            'pnpm --filter mglaroute-vpn-server-frontend build', commands)
        self.assertIn(
            'pnpm --filter mglaroute-vpn-server-frontend lint', commands)
        self.assertNotIn('deploy', commands.lower().split('build')[0])

    def test_smoke_job(self):
        jobs = load_workflow()['jobs']
        self.assertIn('smoke', jobs)
        smoke = jobs['smoke']
        services = smoke.get('services', {})
        self.assertIn('postgres', services)
        self.assertIn('redis', services)
        self.assertIn('5432', str(services['postgres']['ports']))
        self.assertIn('6379', str(services['redis']['ports']))
        commands = '\n'.join(run_commands(smoke))
        self.assertIn(
            'pnpm --filter mglaroute-vpn-server-backend build', commands)
        self.assertIn('/api/health', commands)
        self.assertIn('"ok"', commands)
        self.assertIn('backend/dist/main.js', commands)
        # Secrets must never be required for PR smoke from forks.
        self.assertNotIn('secrets.', commands)


if __name__ == '__main__':
    unittest.main()
