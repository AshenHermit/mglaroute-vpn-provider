import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../components/ui/card';
import { Switch } from '../components/ui/switch';
import { Loader2, RefreshCw, Play, Save, Square } from 'lucide-react';
import { Alert, AlertDescription } from '../components/ui/alert';

interface ScannerSettings {
  id: string;
  intervalSeconds: number;
  timeoutMs: number;
  concurrency: number;
  latencyThresholdMs: number;
  anycastMinSamples: number;
  anycastThreshold: number | string;
  serviceCheckExpirationSeconds: number;
  serviceProbeDeepEnabled: boolean;
  serviceProbeBodyBytes: number;
  serviceSuccessStatusCodes: string;
  geonodeEnabled: boolean;
  geonodeCountries: string;
  geonodeLimit: number;
  geonodeSyncIntervalSeconds: number;
  providerResultExpirationSeconds: number;
  spysOneEnabled: boolean;
  spysOneCountries: string;
  spysOneXpp: number;
  scanTimeoutSeconds: number;
  maxProfilesPerScan: number;
  enabled: boolean;
  updatedAt: string;
}

interface ScanResult {
  status?: 'completed' | 'stopped' | 'timeout' | 'failed';
  profilesScanned: number;
  succeeded: number;
  failed: number;
  providerPairsScanned?: number;
  providerPairsSkipped?: number;
  error?: string;
}

interface ScannerStatus {
  running: boolean;
  stopping: boolean;
  startedAt: string | null;
  lastHeartbeatAt: string | null;
  lastScanAt: string | null;
  nextScanAt: string | null;
  progress: {
    phase: 'idle' | 'subscriptions' | 'profiles' | 'providers' | 'finishing';
    profilesScanned: number;
    profilesTotal: number;
    profilesSkipped: number;
    providerPairsScanned: number;
    providerPairsSkipped: number;
    elapsedMs: number | null;
  };
  lastScanResult: ScanResult | null;
}

type SettingsForm = {
  intervalSeconds: number;
  timeoutMs: number;
  concurrency: number;
  latencyThresholdMs: number;
  anycastMinSamples: number;
  anycastThreshold: number;
  serviceCheckExpirationSeconds: number;
  serviceProbeDeepEnabled: boolean;
  serviceProbeBodyBytes: number;
  serviceSuccessStatusCodes: string;
  geonodeEnabled: boolean;
  geonodeCountries: string;
  geonodeLimit: number;
  geonodeSyncIntervalSeconds: number;
  providerResultExpirationSeconds: number;
  spysOneEnabled: boolean;
  spysOneCountries: string;
  spysOneXpp: number;
  scanTimeoutSeconds: number;
  maxProfilesPerScan: number;
  enabled: boolean;
};

export function SettingsPage() {
  const [settings, setSettings] = useState<ScannerSettings | null>(null);
  const [status, setStatus] = useState<ScannerStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [formData, setFormData] = useState<SettingsForm>({
    intervalSeconds: 300,
    timeoutMs: 5000,
    concurrency: 10,
    latencyThresholdMs: 5000,
    anycastMinSamples: 3,
    anycastThreshold: 0.5,
    serviceCheckExpirationSeconds: 3600,
    serviceProbeDeepEnabled: true,
    serviceProbeBodyBytes: 32768,
    serviceSuccessStatusCodes: '',
    geonodeEnabled: true,
    geonodeCountries: 'RU',
    geonodeLimit: 500,
    geonodeSyncIntervalSeconds: 3600,
    providerResultExpirationSeconds: 900,
    spysOneEnabled: false,
    spysOneCountries: 'RU',
    spysOneXpp: 0,
    scanTimeoutSeconds: 1800,
    maxProfilesPerScan: 500,
    enabled: true,
  });

  const fetchStatus = useCallback(async () => {
    try {
      const data = await api.get<ScannerStatus>('/api/scanner/status');
      setStatus(data);
      if (!data.running && !data.stopping) setScanning(false);
    } catch {
      // Status polling is best-effort; keep the last known state.
    }
  }, []);

  const fetchSettings = async () => {
    try {
      setLoading(true);
      const [settingsData, statusData] = await Promise.all([
        api.get<ScannerSettings>('/api/settings'),
        api.get<ScannerStatus>('/api/scanner/status'),
      ]);
      setSettings(settingsData);
      setStatus(statusData);
      setFormData({
        intervalSeconds: settingsData.intervalSeconds,
        timeoutMs: settingsData.timeoutMs,
        concurrency: settingsData.concurrency,
        latencyThresholdMs: settingsData.latencyThresholdMs,
        anycastMinSamples: settingsData.anycastMinSamples,
        anycastThreshold: Number(settingsData.anycastThreshold),
        serviceCheckExpirationSeconds: Number(settingsData.serviceCheckExpirationSeconds) || 3600,
        serviceProbeDeepEnabled: settingsData.serviceProbeDeepEnabled !== false,
        serviceProbeBodyBytes: Number(settingsData.serviceProbeBodyBytes) || 0,
        serviceSuccessStatusCodes: settingsData.serviceSuccessStatusCodes ?? '',
        geonodeEnabled: settingsData.geonodeEnabled !== false,
        geonodeCountries: settingsData.geonodeCountries ?? 'RU',
        geonodeLimit: Number(settingsData.geonodeLimit) || 500,
        geonodeSyncIntervalSeconds: Number(settingsData.geonodeSyncIntervalSeconds) || 3600,
        providerResultExpirationSeconds: Number(settingsData.providerResultExpirationSeconds) || 900,
        spysOneEnabled: settingsData.spysOneEnabled === true,
        spysOneCountries: settingsData.spysOneCountries ?? 'RU',
        spysOneXpp: Number(settingsData.spysOneXpp) || 0,
        scanTimeoutSeconds: Number(settingsData.scanTimeoutSeconds) || 1800,
        maxProfilesPerScan: Number(settingsData.maxProfilesPerScan) || 500,
        enabled: settingsData.enabled,
      });
      setError(null);
    } catch (err: unknown) {
      const e = err as { message?: string };
      setError(e.message || 'Failed to load settings');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchSettings();
  }, []);

  useEffect(() => {
    if (!status?.running && !status?.stopping) return;
    const timer = window.setInterval(() => { void fetchStatus(); }, 2000);
    return () => window.clearInterval(timer);
  }, [status?.running, status?.stopping, fetchStatus]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setSaving(true);
    try {
      await api.put('/api/settings', formData);
      setSuccess('Settings saved successfully');
      await fetchSettings();
    } catch (err: unknown) {
      const e = err as { message?: string };
      setError(e.message || 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  const handleRunScan = async () => {
    setError(null);
    setScanning(true);
    try {
      const result = await api.post<{ started: boolean; reason: string | null }>('/api/scanner/run');
      if (result.started) {
        setSuccess('Scan started');
      } else {
        setSuccess(result.reason === 'stopping' ? 'Scan is stopping' : 'Scan already running');
      }
      await fetchStatus();
    } catch (err: unknown) {
      const e = err as { message?: string };
      setError(e.message || 'Failed to start scan');
      setScanning(false);
    }
  };

  const handleStopScan = async () => {
    setError(null);
    try {
      await api.post('/api/scanner/stop');
      setSuccess('Stop requested');
      await fetchStatus();
    } catch (err: unknown) {
      const e = err as { message?: string };
      setError(e.message || 'Failed to stop scan');
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold">Scanner Settings</h1>
          <p className="text-muted-foreground">Configure the VPN server scanner</p>
        </div>
        <Button variant="outline" size="sm" onClick={fetchSettings} disabled={loading}>
          <RefreshCw className={`mr-2 h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {success && <Alert variant="success"><AlertDescription>{success}</AlertDescription></Alert>}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Scanner Configuration</CardTitle>
            <CardDescription>Adjust scanner behavior and thresholds</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="intervalSeconds">Scan Interval (seconds)</Label>
                <Input
                  id="intervalSeconds"
                  type="number"
                  min="60"
                  max="86400"
                  value={formData.intervalSeconds}
                  onChange={(e) => setFormData({ ...formData, intervalSeconds: Number(e.target.value) })}
                  disabled={saving}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="timeoutMs">Scan Timeout (ms)</Label>
                <Input
                  id="timeoutMs"
                  type="number"
                  min="1000"
                  max="300000"
                  value={formData.timeoutMs}
                  onChange={(e) => setFormData({ ...formData, timeoutMs: Number(e.target.value) })}
                  disabled={saving}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="concurrency">Concurrency</Label>
                <Input
                  id="concurrency"
                  type="number"
                  min="1"
                  max="100"
                  value={formData.concurrency}
                  onChange={(e) => setFormData({ ...formData, concurrency: Number(e.target.value) })}
                  disabled={saving}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="scanTimeoutSeconds">Scan Timeout (seconds)</Label>
                <Input
                  id="scanTimeoutSeconds"
                  type="number"
                  min="60"
                  max="86400"
                  value={formData.scanTimeoutSeconds}
                  onChange={(e) => setFormData({ ...formData, scanTimeoutSeconds: Number(e.target.value) })}
                  disabled={saving}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="maxProfilesPerScan">Max Profiles Per Scan</Label>
                <Input
                  id="maxProfilesPerScan"
                  type="number"
                  min="1"
                  max="10000"
                  value={formData.maxProfilesPerScan}
                  onChange={(e) => setFormData({ ...formData, maxProfilesPerScan: Number(e.target.value) })}
                  disabled={saving}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="latencyThresholdMs">Latency Threshold (ms)</Label>
                <Input
                  id="latencyThresholdMs"
                  type="number"
                  min="100"
                  max="60000"
                  value={formData.latencyThresholdMs}
                  onChange={(e) => setFormData({ ...formData, latencyThresholdMs: Number(e.target.value) })}
                  disabled={saving}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="anycastThreshold">AnyCast Threshold</Label>
                <Input
                  id="anycastThreshold"
                  type="number"
                  min="0"
                  max="1"
                  step="0.01"
                  value={formData.anycastThreshold}
                  onChange={(e) => setFormData({ ...formData, anycastThreshold: Number(e.target.value) })}
                  disabled={saving}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="serviceCheckExpirationSeconds">Service Check Expiration (seconds)</Label>
                <Input
                  id="serviceCheckExpirationSeconds"
                  type="number"
                  min="60"
                  max="604800"
                  value={formData.serviceCheckExpirationSeconds}
                  onChange={(e) => setFormData({ ...formData, serviceCheckExpirationSeconds: Number(e.target.value) })}
                  disabled={saving}
                />
                <p className="text-xs text-muted-foreground">
                  How long a service availability result is cached per server before it is rechecked.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <Switch
                  id="serviceProbeDeepEnabled"
                  checked={formData.serviceProbeDeepEnabled}
                  onCheckedChange={(checked) => setFormData({ ...formData, serviceProbeDeepEnabled: checked })}
                  disabled={saving}
                />
                <Label htmlFor="serviceProbeDeepEnabled" className="mb-0">
                  Deep probe enabled
                </Label>
              </div>

              <div className="space-y-2">
                <Label htmlFor="serviceProbeBodyBytes">Deep probe body bytes (default)</Label>
                <Input
                  id="serviceProbeBodyBytes"
                  type="number"
                  min="0"
                  max="1048576"
                  value={formData.serviceProbeBodyBytes}
                  onChange={(e) => setFormData({ ...formData, serviceProbeBodyBytes: Number(e.target.value) })}
                  disabled={saving}
                />
                <p className="text-xs text-muted-foreground">
                  Minimum response body bytes to read per test URL. 0 = status only.
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="serviceSuccessStatusCodes">Success status codes</Label>
                <Input
                  id="serviceSuccessStatusCodes"
                  value={formData.serviceSuccessStatusCodes}
                  onChange={(e) => setFormData({ ...formData, serviceSuccessStatusCodes: e.target.value })}
                  placeholder="200,204 (empty = any 2xx)"
                  disabled={saving}
                />
                <p className="text-xs text-muted-foreground">
                  Comma-separated 100-599 codes accepted as success. Empty means any 2xx.
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="geonodeSyncIntervalSeconds">Proxy source sync interval (seconds)</Label>
                <Input
                  id="geonodeSyncIntervalSeconds"
                  type="number"
                  min="60"
                  value={formData.geonodeSyncIntervalSeconds}
                  onChange={(e) => setFormData({ ...formData, geonodeSyncIntervalSeconds: Number(e.target.value) })}
                  disabled={saving}
                />
                <p className="text-xs text-muted-foreground">
                  Minimum interval between automatic GeoNode and spys.one syncs (min 60).
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="providerResultExpirationSeconds">Provider result expiration (seconds)</Label>
                <Input
                  id="providerResultExpirationSeconds"
                  type="number"
                  min="60"
                  value={formData.providerResultExpirationSeconds}
                  onChange={(e) => setFormData({ ...formData, providerResultExpirationSeconds: Number(e.target.value) })}
                  disabled={saving}
                />
                <p className="text-xs text-muted-foreground">
                  Freshness cutoff for provider-proven server results (min 60).
                </p>
              </div>

              <div className="rounded-md border p-4 space-y-4">
                <h3 className="text-sm font-semibold">GeoNode source</h3>
                <div className="flex items-center gap-2">
                  <Switch
                    id="geonodeEnabled"
                    checked={formData.geonodeEnabled}
                    onCheckedChange={(checked) => setFormData({ ...formData, geonodeEnabled: checked })}
                    disabled={saving}
                  />
                  <Label htmlFor="geonodeEnabled" className="mb-0">
                    GeoNode provider source enabled
                  </Label>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="geonodeCountries">GeoNode countries</Label>
                  <Input
                    id="geonodeCountries"
                    type="text"
                    placeholder="RU,DE,US"
                    value={formData.geonodeCountries}
                    onChange={(e) => setFormData({ ...formData, geonodeCountries: e.target.value.toUpperCase() })}
                    disabled={saving}
                  />
                  <p className="text-xs text-muted-foreground">
                    Comma-separated 2-letter uppercase country codes. Empty fetches all countries.
                  </p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="geonodeLimit">GeoNode rows per country</Label>
                  <Input
                    id="geonodeLimit"
                    type="number"
                    min="1"
                    max="500"
                    step="1"
                    value={formData.geonodeLimit}
                    onChange={(e) => setFormData({ ...formData, geonodeLimit: Number(e.target.value) })}
                    disabled={saving}
                  />
                  <p className="text-xs text-muted-foreground">
                    GeoNode API page limit, 1..500 (default 500).
                  </p>
                </div>
              </div>

              <div className="rounded-md border p-4 space-y-4">
                <h3 className="text-sm font-semibold">spys.one source</h3>
                <div className="flex items-center gap-2">
                  <Switch
                    id="spysOneEnabled"
                    checked={formData.spysOneEnabled}
                    onCheckedChange={(checked) => setFormData({ ...formData, spysOneEnabled: checked })}
                    disabled={saving}
                  />
                  <Label htmlFor="spysOneEnabled" className="mb-0">
                    spys.one provider source enabled
                  </Label>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="spysOneCountries">spys.one countries</Label>
                <Input
                  id="spysOneCountries"
                  type="text"
                  placeholder="RU,DE,US"
                  value={formData.spysOneCountries}
                  onChange={(e) => setFormData({ ...formData, spysOneCountries: e.target.value.toUpperCase() })}
                  disabled={saving}
                />
                <p className="text-xs text-muted-foreground">
                  Comma-separated 2-letter uppercase country codes. Empty disables all countries.
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="spysOneXpp">spys.one rows per country (xpp)</Label>
                <Input
                  id="spysOneXpp"
                  type="number"
                  min="0"
                  max="5"
                  step="1"
                  value={formData.spysOneXpp}
                  onChange={(e) => setFormData({ ...formData, spysOneXpp: Number(e.target.value) })}
                  disabled={saving}
                />
                <p className="text-xs text-muted-foreground">
                  0 = 30 rows, 1 = 100, 2 = 200, 3 = 300, 4 = 400, 5 = 500. Higher values time out more often (30s fetch timeout).
                </p>
              </div>
              </div>

              <div className="flex items-center gap-2">
                <Switch
                  id="enabled"
                  checked={formData.enabled}
                  onCheckedChange={(checked) => setFormData({ ...formData, enabled: checked })}
                  disabled={saving}
                />
                <Label htmlFor="enabled" className="mb-0">
                  Scanner Enabled
                </Label>
              </div>

              <Button type="submit" disabled={saving}>
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                <Save className="mr-2 h-4 w-4" />
                Save Settings
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Scanner Status</CardTitle>
            <CardDescription>Current scanner state and controls</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>Status</Label>
              <div className="flex items-center gap-3">
                <span
                  className={`flex h-3 w-3 rounded-full ${
                    status?.stopping ? 'bg-amber-500' : status?.running ? 'bg-green-500' : 'bg-gray-400'
                  }`}
                />
                <span className="font-medium">
                  {status?.stopping ? 'Stopping' : status?.running ? 'Running' : 'Idle'}
                </span>
              </div>
            </div>

            <div className="space-y-2">
              <Label>Started</Label>
              <p className="text-muted-foreground font-mono text-sm">
                {status?.startedAt ? formatDateTime(status.startedAt) : 'Not running'}
              </p>
            </div>

            <div className="space-y-2">
              <Label>Last heartbeat</Label>
              <p className="text-muted-foreground font-mono text-sm">
                {status?.lastHeartbeatAt ? formatDateTime(status.lastHeartbeatAt) : 'Never'}
              </p>
            </div>

            <div className="space-y-2">
              <Label>Last Scan</Label>
              <p className="text-muted-foreground font-mono text-sm">
                {status?.lastScanAt ? formatDateTime(status.lastScanAt) : 'Never'}
              </p>
            </div>

            <div className="space-y-2">
              <Label>Next Scheduled Scan</Label>
              <p className="text-muted-foreground font-mono text-sm">
                {status?.nextScanAt ? formatDateTime(status.nextScanAt) : 'Not scheduled'}
              </p>
            </div>

            <div className="space-y-2 border-t pt-4">
              <Label>Progress</Label>
              <div className="flex flex-wrap gap-4 text-sm">
                <span>Phase: <strong>{status?.progress.phase ?? 'idle'}</strong></span>
                <span>
                  Profiles: <strong>{status?.progress.profilesScanned ?? 0}/{status?.progress.profilesTotal ?? 0}</strong>
                </span>
                <span>Skipped: <strong>{status?.progress.profilesSkipped ?? 0}</strong></span>
                <span>Provider pairs: <strong>{status?.progress.providerPairsScanned ?? 0}</strong></span>
                <span>Elapsed: <strong>{status?.progress.elapsedMs ?? 0} ms</strong></span>
              </div>
            </div>

            <div className="space-y-2 border-t pt-4">
              <Label>Last Scan Result</Label>
              <div className="flex flex-wrap gap-4 text-sm">
                <span>Status: <strong>{status?.lastScanResult?.status ?? 'completed'}</strong></span>
                <span>Scanned: <strong>{status?.lastScanResult?.profilesScanned ?? 0}</strong></span>
                <span>Succeeded: <strong>{status?.lastScanResult?.succeeded ?? 0}</strong></span>
                <span>Failed: <strong>{status?.lastScanResult?.failed ?? 0}</strong></span>
              </div>
              {status?.lastScanResult?.error && (
                <p className="text-sm text-destructive">{status.lastScanResult.error}</p>
              )}
            </div>

            <div className="pt-4 border-t space-y-2">
              <div className="flex gap-2">
                <Button
                  onClick={handleRunScan}
                  disabled={saving || scanning || status?.running || status?.stopping}
                >
                  {(scanning || status?.running) && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  <Play className="mr-2 h-4 w-4" />
                  Run Scan Now
                </Button>
                <Button
                  variant="outline"
                  onClick={handleStopScan}
                  disabled={!status?.running || status?.stopping}
                >
                  <Square className="mr-2 h-4 w-4" />
                  Stop Scan
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                This triggers a scan of the current slice of enabled servers and online services.
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Settings Information</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground space-y-2">
          <p>Settings are stored as a singleton row (id=singleton) in the database.</p>
          <p>Last updated: {settings?.updatedAt ? formatDateTime(settings.updatedAt) : 'Never'}</p>
          <p className="font-mono">
            <strong>intervalSeconds:</strong> How often to run automatic scans (cron).<br />
            <strong>timeoutMs:</strong> Maximum time to wait for a single server check.<br />
            <strong>concurrency:</strong> Number of servers to check in parallel.<br />
            <strong>latencyThresholdMs:</strong> Servers above this latency are considered slow.<br />
            <strong>anycastMinSamples:</strong> retained for API compatibility; unused by the availability-based score.<br />
            <strong>anycastThreshold:</strong> Confidence threshold for flagging an AnyCast server.<br />
            <strong>serviceCheckExpirationSeconds:</strong> How long a service check result stays valid per server.<br />
            <strong>serviceProbeDeepEnabled:</strong> Read response bodies for service checks by default.<br />
            <strong>serviceProbeBodyBytes:</strong> Default minimum response body bytes (0-1048576).<br />
            <strong>serviceSuccessStatusCodes:</strong> Default accepted status codes; empty = any 2xx.<br />
            <strong>geonodeSyncIntervalSeconds:</strong> Minimum interval between automatic proxy source syncs (GeoNode + spys.one, min 60).<br />
            <strong>providerResultExpirationSeconds:</strong> Freshness cutoff for provider-scoped results (min 60).<br />
            <strong>geonodeEnabled:</strong> Enable proxylist.geonode.com proxy source (default true).<br />
            <strong>geonodeCountries:</strong> Comma-separated 2-letter countries fetched from GeoNode (e.g. RU,DE); empty = all countries.<br />
            <strong>geonodeLimit:</strong> GeoNode API page limit, 1..500 (default 500).<br />
            <strong>spysOneEnabled:</strong> Enable spys.one HTML proxy source (default false).<br />
            <strong>spysOneCountries:</strong> Comma-separated 2-letter countries fetched from spys.one (e.g. RU,DE).<br />
            <strong>spysOneXpp:</strong> spys.one page size code 0..5 (30..500 rows per country, 30 by default).<br />
            <strong>scanTimeoutSeconds:</strong> Hard timeout for the whole scan (60-86400).<br />
            <strong>maxProfilesPerScan:</strong> Server slice checked per run; the cursor persists between runs (1-10000).<br />
            <strong>enabled:</strong> Enable/disable automatic scanning.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
