import { useEffect, useRef, useState } from 'react';
import { api, getErrorMessage } from '../lib/api';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Card, CardContent } from '../components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '../components/ui/dialog';
import { Alert, AlertDescription } from '../components/ui/alert';
import { Badge } from '../components/ui/badge';
import {
  Edit,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';

type ProviderProtocol = 'socks5' | 'http' | 'https' | 'vless' | 'vmess' | 'trojan' | 'ss';

interface Provider {
  id: string;
  slug: string;
  name: string;
  asn: string;
  isp: string;
  enabled: boolean;
}

interface ProviderEndpoint {
  id: string;
  providerId: string;
  protocol: ProviderProtocol;
  host: string;
  port: number;
  priority: number;
  enabled: boolean;
  lastCheckedAt: string | null;
  lastCheckOk: boolean | null;
  healthLatencyMs: number | null;
  configUri: string | null;
}

interface ProviderDraft {
  slug: string;
  name: string;
  asn: string;
  isp: string;
  enabled: boolean;
}

interface EndpointDraft {
  protocol: ProviderProtocol;
  host: string;
  port: string;
  priority: string;
  enabled: boolean;
  configUri: string;
}

interface SyncResult {
  providers?: number;
  endpoints?: number;
  skippedSocks4?: number;
}

const PROTOCOLS: ProviderProtocol[] = ['socks5', 'http', 'https', 'vless', 'vmess', 'trojan', 'ss'];
const CONFIG_PROTOCOLS = new Set<ProviderProtocol>(['vless', 'vmess', 'trojan', 'ss']);

const emptyProviderDraft = (): ProviderDraft => ({
  slug: '',
  name: '',
  asn: '',
  isp: '',
  enabled: true,
});

const emptyEndpointDraft = (): EndpointDraft => ({
  protocol: 'socks5',
  host: '',
  port: '',
  priority: '0',
  enabled: true,
  configUri: '',
});

const isConfigProtocol = (protocol: ProviderProtocol): boolean => CONFIG_PROTOCOLS.has(protocol);

const endpointPayload = (draft: EndpointDraft) => {
  const port = Number(draft.port);
  const priority = Number(draft.priority);
  if (isConfigProtocol(draft.protocol)) {
    return {
      protocol: draft.protocol,
      configUri: draft.configUri,
      priority,
      enabled: draft.enabled,
    };
  }
  return {
    protocol: draft.protocol,
    host: draft.host,
    port,
    priority,
    enabled: draft.enabled,
  };
};

export function ProvidersPage() {
  const [providers, setProviders] = useState<Provider[]>([]);
  const [endpoints, setEndpoints] = useState<ProviderEndpoint[]>([]);
  const [endpointCounts, setEndpointCounts] = useState<Record<string, number>>({});
  const [selectedProviderId, setSelectedProviderId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [endpointsLoading, setEndpointsLoading] = useState(false);
  const [error, setError] = useState('');
  const [syncResult, setSyncResult] = useState('');

  const [providerDialogOpen, setProviderDialogOpen] = useState(false);
  const [editingProvider, setEditingProvider] = useState<Provider | null>(null);
  const [providerDraft, setProviderDraft] = useState<ProviderDraft>(emptyProviderDraft());
  const [providerFormError, setProviderFormError] = useState('');
  const [savingProvider, setSavingProvider] = useState(false);

  const [endpointDialogOpen, setEndpointDialogOpen] = useState(false);
  const [editingEndpoint, setEditingEndpoint] = useState<ProviderEndpoint | null>(null);
  const [endpointDraft, setEndpointDraft] = useState<EndpointDraft>(emptyEndpointDraft());
  const [endpointFormError, setEndpointFormError] = useState('');
  const [savingEndpoint, setSavingEndpoint] = useState(false);

  async function fetchProviders(): Promise<void> {
    setLoading(true);
    setError('');
    try {
      const rows = await api.get<Provider[]>('/api/providers');
      setProviders(rows);
      setSelectedProviderId((current) => {
        if (current && rows.some((row) => row.id === current)) return current;
        return rows[0]?.id ?? null;
      });
      await Promise.all(
        rows.map(async (provider) => {
          try {
            const rows = await api.get<ProviderEndpoint[]>(`/api/providers/${provider.id}/endpoints`);
            setEndpointCounts((current) => ({ ...current, [provider.id]: rows.length }));
          } catch {
            // Count stays unavailable for this provider; selection still loads its endpoints.
          }
        }),
      );
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to load providers'));
    } finally {
      setLoading(false);
    }
  }

  const endpointRequestToken = useRef(0);

  async function fetchEndpoints(providerId: string): Promise<void> {
    const requestToken = ++endpointRequestToken.current;
    setEndpointsLoading(true);
    try {
      const rows = await api.get<ProviderEndpoint[]>(`/api/providers/${providerId}/endpoints`);
      if (requestToken !== endpointRequestToken.current) return;
      setEndpoints(rows);
      setEndpointCounts((current) => ({ ...current, [providerId]: rows.length }));
    } catch (err) {
      if (requestToken !== endpointRequestToken.current) return;
      setError(getErrorMessage(err, 'Failed to load endpoints'));
      setEndpoints([]);
    } finally {
      if (requestToken === endpointRequestToken.current) {
        setEndpointsLoading(false);
      }
    }
  }

  useEffect(() => {
    void fetchProviders();
  }, []);

  useEffect(() => {
    if (selectedProviderId) {
      void fetchEndpoints(selectedProviderId);
    } else {
      endpointRequestToken.current += 1;
      setEndpoints([]);
      setEndpointsLoading(false);
    }
  }, [selectedProviderId]);

  function openProviderDialog(provider: Provider | null): void {
    setError('');
    setProviderFormError('');
    setEditingProvider(provider);
    setProviderDraft(
      provider
        ? {
            slug: provider.slug,
            name: provider.name,
            asn: provider.asn,
            isp: provider.isp,
            enabled: provider.enabled,
          }
        : emptyProviderDraft(),
    );
    setProviderDialogOpen(true);
  }

  function openEndpointDialog(endpoint: ProviderEndpoint | null): void {
    if (!selectedProviderId) return;
    setError('');
    setEndpointFormError('');
    setEditingEndpoint(endpoint);
    setEndpointDraft(
      endpoint
        ? {
            protocol: endpoint.protocol,
            host: endpoint.host,
            port: String(endpoint.port),
            priority: String(endpoint.priority),
            enabled: endpoint.enabled,
            configUri: endpoint.configUri ?? '',
          }
        : emptyEndpointDraft(),
    );
    setEndpointDialogOpen(true);
  }

  async function handleProviderSubmit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!providerDraft.name.trim() || !providerDraft.asn.trim() || !providerDraft.isp.trim()) {
      setProviderFormError('Name, ASN and ISP are required');
      return;
    }
    setSavingProvider(true);
    setProviderFormError('');
    try {
      const payload = {
        name: providerDraft.name.trim(),
        asn: providerDraft.asn.trim(),
        isp: providerDraft.isp.trim(),
        enabled: providerDraft.enabled,
        ...(providerDraft.slug.trim() ? { slug: providerDraft.slug.trim() } : {}),
      };
      if (editingProvider) {
        await api.put(`/api/providers/${editingProvider.id}`, payload);
      } else {
        await api.post('/api/providers', payload);
      }
      setProviderDialogOpen(false);
      await fetchProviders();
    } catch (err) {
      setProviderFormError(getErrorMessage(err, 'Failed to save provider'));
    } finally {
      setSavingProvider(false);
    }
  }

  async function handleDeleteProvider(provider: Provider): Promise<void> {
    if (!window.confirm(`Delete provider ${provider.name}?`)) return;
    setError('');
    try {
      await api.delete(`/api/providers/${provider.id}`);
      if (selectedProviderId === provider.id) setSelectedProviderId(null);
      await fetchProviders();
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to delete provider'));
    }
  }

  async function handleSyncAll(): Promise<void> {
    setError('');
    setSyncResult('');
    try {
      const result = await api.post<SyncResult>('/api/providers/sync');
      setSyncResult(
        `Synced ${result?.providers ?? 0} providers, ${result?.endpoints ?? 0} endpoints, skipped ${result?.skippedSocks4 ?? 0} socks4`,
      );
      await fetchProviders();
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to sync providers'));
    }
  }

  async function handleRefreshProvider(provider: Provider): Promise<void> {
    setError('');
    setSyncResult('');
    try {
      const result = await api.post<SyncResult>(`/api/providers/${provider.id}/refresh`);
      setSyncResult(
        `Refreshed ${provider.name}: ${result?.endpoints ?? 0} endpoints, skipped ${result?.skippedSocks4 ?? 0} socks4`,
      );
      await fetchProviders();
      if (selectedProviderId === provider.id) await fetchEndpoints(provider.id);
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to refresh provider'));
    }
  }

  async function handleEndpointSubmit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!selectedProviderId) return;
    setSavingEndpoint(true);
    setEndpointFormError('');
    try {
      const payload = endpointPayload(endpointDraft);
      if (editingEndpoint) {
        await api.put(
          `/api/providers/${selectedProviderId}/endpoints/${editingEndpoint.id}`,
          payload,
        );
      } else {
        await api.post(`/api/providers/${selectedProviderId}/endpoints`, payload);
      }
      setEndpointDialogOpen(false);
      await fetchEndpoints(selectedProviderId);
    } catch (err) {
      setEndpointFormError(getErrorMessage(err, 'Failed to save endpoint'));
    } finally {
      setSavingEndpoint(false);
    }
  }

  async function handleDeleteEndpoint(endpoint: ProviderEndpoint): Promise<void> {
    if (!selectedProviderId) return;
    if (!window.confirm('Delete this endpoint?')) return;
    setError('');
    try {
      await api.delete(`/api/providers/${selectedProviderId}/endpoints/${endpoint.id}`);
      await fetchEndpoints(selectedProviderId);
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to delete endpoint'));
    }
  }

  const selectedProvider = providers.find((provider) => provider.id === selectedProviderId) ?? null;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold">Providers</h1>
          <p className="text-muted-foreground">Manage proxy providers, GeoNode sync and endpoints</p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void fetchProviders()}
            disabled={loading}
          >
            <RefreshCw className={`mr-2 h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Button variant="outline" size="sm" onClick={() => void handleSyncAll()} disabled={loading}>
            Sync All
          </Button>
          <Dialog open={providerDialogOpen} onOpenChange={setProviderDialogOpen}>
            <DialogTrigger asChild>
              <Button onClick={() => openProviderDialog(null)}>
                <Plus className="mr-2 h-4 w-4" />
                Add Provider
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-xl">
              <DialogHeader>
                <DialogTitle>{editingProvider ? 'Edit Provider' : 'New Provider'}</DialogTitle>
                <DialogDescription>Configure provider identity and status</DialogDescription>
              </DialogHeader>
              <form onSubmit={(event) => void handleProviderSubmit(event)}>
                <div className="grid gap-4 py-4">
                  {providerFormError && (
                    <Alert variant="destructive">
                      <AlertDescription>{providerFormError}</AlertDescription>
                    </Alert>
                  )}
                  <div className="space-y-2">
                    <Label htmlFor="provider-slug">Slug (optional)</Label>
                    <Input
                      id="provider-slug"
                      value={providerDraft.slug}
                      onChange={(event) =>
                        setProviderDraft({ ...providerDraft, slug: event.target.value })
                      }
                      placeholder="as8359"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="provider-name">Name</Label>
                    <Input
                      id="provider-name"
                      value={providerDraft.name}
                      onChange={(event) =>
                        setProviderDraft({ ...providerDraft, name: event.target.value })
                      }
                      required
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="provider-asn">ASN</Label>
                      <Input
                        id="provider-asn"
                        value={providerDraft.asn}
                        onChange={(event) =>
                          setProviderDraft({ ...providerDraft, asn: event.target.value })
                        }
                        placeholder="AS8359"
                        required
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="provider-isp">ISP</Label>
                      <Input
                        id="provider-isp"
                        value={providerDraft.isp}
                        onChange={(event) =>
                          setProviderDraft({ ...providerDraft, isp: event.target.value })
                        }
                        required
                      />
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      id="provider-enabled"
                      type="checkbox"
                      className="h-4 w-4"
                      checked={providerDraft.enabled}
                      onChange={(event) =>
                        setProviderDraft({ ...providerDraft, enabled: event.target.checked })
                      }
                    />
                    <Label htmlFor="provider-enabled">Enabled</Label>
                  </div>
                </div>
                <DialogFooter>
                  <Button type="button" variant="outline" onClick={() => setProviderDialogOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={savingProvider}>
                    {savingProvider && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Save
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {syncResult && (
        <Alert variant="success">
          <AlertDescription>{syncResult}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardContent className="p-0">
          {loading ? (
            <div className="flex h-32 items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Slug</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead>ASN</TableHead>
                  <TableHead>ISP</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Endpoints</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {providers.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center text-muted-foreground">
                      No providers configured
                    </TableCell>
                  </TableRow>
                ) : (
                  providers.map((provider) => (
                    <TableRow
                      key={provider.id}
                      className={selectedProviderId === provider.id ? 'bg-muted/50' : undefined}
                      onClick={() => setSelectedProviderId(provider.id)}
                    >
                      <TableCell className="font-mono">{provider.slug}</TableCell>
                      <TableCell>{provider.name}</TableCell>
                      <TableCell>{provider.asn}</TableCell>
                      <TableCell>{provider.isp}</TableCell>
                      <TableCell>
                        <Badge variant={provider.enabled ? 'success' : 'secondary'}>
                          {provider.enabled ? 'Enabled' : 'Disabled'}
                        </Badge>
                      </TableCell>
                      <TableCell>{endpointCounts[provider.id] ?? '—'}</TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-2" onClick={(event) => event.stopPropagation()}>
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Refresh provider"
                            onClick={() => void handleRefreshProvider(provider)}
                          >
                            <RefreshCw className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Edit provider"
                            onClick={() => openProviderDialog(provider)}
                          >
                            <Edit className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Delete provider"
                            className="text-destructive hover:text-destructive"
                            onClick={() => void handleDeleteProvider(provider)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between pt-6">
            <div>
              <h2 className="text-xl font-semibold">
                Endpoints {selectedProvider ? `for ${selectedProvider.name}` : ''}
              </h2>
              <p className="text-sm text-muted-foreground">
                Endpoint count: {endpoints.length}
              </p>
            </div>
            <Dialog open={endpointDialogOpen} onOpenChange={setEndpointDialogOpen}>
              <DialogTrigger asChild>
                <Button size="sm" disabled={!selectedProviderId} onClick={() => openEndpointDialog(null)}>
                  <Plus className="mr-2 h-4 w-4" />
                  Add Endpoint
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-xl">
                <DialogHeader>
                  <DialogTitle>{editingEndpoint ? 'Edit Endpoint' : 'New Endpoint'}</DialogTitle>
                  <DialogDescription>
                    Manual protocols require config URI; plain protocols use host and port
                  </DialogDescription>
                </DialogHeader>
                <form onSubmit={(event) => void handleEndpointSubmit(event)}>
                  <div className="grid gap-4 py-4">
                    {endpointFormError && (
                      <Alert variant="destructive">
                        <AlertDescription>{endpointFormError}</AlertDescription>
                      </Alert>
                    )}
                    <div className="space-y-2">
                      <Label htmlFor="endpoint-protocol">Protocol</Label>
                      <select
                        id="endpoint-protocol"
                        className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                        value={endpointDraft.protocol}
                        onChange={(event) =>
                          setEndpointDraft({
                            ...endpointDraft,
                            protocol: event.target.value as ProviderProtocol,
                          })
                        }
                      >
                        {PROTOCOLS.map((protocol) => (
                          <option key={protocol} value={protocol}>
                            {protocol}
                          </option>
                        ))}
                      </select>
                    </div>
                    {isConfigProtocol(endpointDraft.protocol) ? (
                      <div className="space-y-2">
                        <Label htmlFor="endpoint-config-uri">Config URI</Label>
                        <Input
                          id="endpoint-config-uri"
                          value={endpointDraft.configUri}
                          onChange={(event) =>
                            setEndpointDraft({ ...endpointDraft, configUri: event.target.value })
                          }
                          placeholder="vless://..."
                          required
                        />
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label htmlFor="endpoint-host">Host</Label>
                          <Input
                            id="endpoint-host"
                            value={endpointDraft.host}
                            onChange={(event) =>
                              setEndpointDraft({ ...endpointDraft, host: event.target.value })
                            }
                            required
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="endpoint-port">Port</Label>
                          <Input
                            id="endpoint-port"
                            type="number"
                            min={1}
                            max={65535}
                            value={endpointDraft.port}
                            onChange={(event) =>
                              setEndpointDraft({ ...endpointDraft, port: event.target.value })
                            }
                            required
                          />
                        </div>
                      </div>
                    )}
                    <div className="space-y-2">
                      <Label htmlFor="endpoint-priority">Priority</Label>
                      <Input
                        id="endpoint-priority"
                        type="number"
                        value={endpointDraft.priority}
                        onChange={(event) =>
                          setEndpointDraft({ ...endpointDraft, priority: event.target.value })
                        }
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        id="endpoint-enabled"
                        type="checkbox"
                        className="h-4 w-4"
                        checked={endpointDraft.enabled}
                        onChange={(event) =>
                          setEndpointDraft({ ...endpointDraft, enabled: event.target.checked })
                        }
                      />
                      <Label htmlFor="endpoint-enabled">Enabled</Label>
                    </div>
                  </div>
                  <DialogFooter>
                    <Button type="button" variant="outline" onClick={() => setEndpointDialogOpen(false)}>
                      Cancel
                    </Button>
                    <Button type="submit" disabled={savingEndpoint}>
                      {savingEndpoint && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                      Save
                    </Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
          </div>

          {endpointsLoading ? (
            <div className="flex h-32 items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Protocol</TableHead>
                  <TableHead>Host:Port</TableHead>
                  <TableHead>Priority</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Last Check</TableHead>
                  <TableHead>Latency</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {endpoints.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center text-muted-foreground">
                      {selectedProviderId ? 'No endpoints for this provider' : 'Select a provider'}
                    </TableCell>
                  </TableRow>
                ) : (
                  endpoints.map((endpoint) => (
                    <TableRow key={endpoint.id}>
                      <TableCell>{endpoint.protocol}</TableCell>
                      <TableCell className="font-mono">
                        {endpoint.host && endpoint.port
                          ? `${endpoint.host}:${endpoint.port}`
                          : '—'}
                      </TableCell>
                      <TableCell>{endpoint.priority}</TableCell>
                      <TableCell>
                        <Badge variant={endpoint.enabled ? 'success' : 'secondary'}>
                          {endpoint.enabled ? 'Enabled' : 'Disabled'}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col gap-1">
                          <span>
                            {endpoint.lastCheckedAt
                              ? new Date(endpoint.lastCheckedAt).toLocaleString()
                              : '—'}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {endpoint.lastCheckOk === null
                              ? 'Not checked'
                              : endpoint.lastCheckOk
                                ? 'OK'
                                : 'Failed'}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>
                        {endpoint.healthLatencyMs === null ? '—' : `${endpoint.healthLatencyMs} ms`}
                      </TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-2">
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Edit endpoint"
                            onClick={() => openEndpointDialog(endpoint)}
                          >
                            <Edit className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Delete endpoint"
                            className="text-destructive hover:text-destructive"
                            onClick={() => void handleDeleteEndpoint(endpoint)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
