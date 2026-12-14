import { useEffect, useState } from 'react';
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
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '../components/ui/dialog';
import { Loader2, Plus, Edit, Trash2, RefreshCw, PlusCircle, X } from 'lucide-react';
import { Alert, AlertDescription } from '../components/ui/alert';

interface ServiceTestUrl {
  url: string;
  deepProbe: boolean;
  customBytes: boolean;
  bodyBytes?: number | null;
  customSuccessCodes: boolean;
  successCodes?: string | null;
}

type ServiceTestUrlDraft = {
  url: string;
  deepProbe: boolean;
  customBytes: boolean;
  bodyBytes: string;
  customSuccessCodes: boolean;
  successCodes: string;
};

interface ScannerSettings {
  serviceProbeDeepEnabled: boolean;
  serviceProbeBodyBytes: number;
}

interface OnlineService {
  id: string;
  name: string;
  testUrls: Array<ServiceTestUrl | string>;
  isEnabled: boolean;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

const MAX_BODY_BYTES = 1048576;

function decodeTestUrl(value: ServiceTestUrl | string): ServiceTestUrlDraft {
  if (typeof value === 'string') {
    return { url: value, deepProbe: true, customBytes: false, bodyBytes: '', customSuccessCodes: false, successCodes: '' };
  }
  return {
    url: value.url ?? '',
    deepProbe: value.deepProbe !== false,
    customBytes: value.customBytes === true,
    bodyBytes: value.bodyBytes == null ? '' : String(value.bodyBytes),
    customSuccessCodes: value.customSuccessCodes === true,
    successCodes: value.successCodes ?? '',
  };
}

function makeDraft(deepEnabled = true, bodyBytes = 32768): ServiceTestUrlDraft {
  return {
    url: '',
    deepProbe: deepEnabled,
    customBytes: false,
    bodyBytes: String(bodyBytes),
    customSuccessCodes: false,
    successCodes: '',
  };
}

function draftToPayload(draft: ServiceTestUrlDraft): ServiceTestUrl {
  const body = Number(draft.bodyBytes);
  const bodyBytes = draft.customBytes && Number.isFinite(body) ? Math.min(MAX_BODY_BYTES, Math.max(0, Math.trunc(body))) : undefined;
  return {
    url: draft.url.trim(),
    deepProbe: draft.deepProbe,
    customBytes: draft.customBytes,
    ...(bodyBytes !== undefined ? { bodyBytes } : {}),
    customSuccessCodes: draft.customSuccessCodes,
    ...(draft.customSuccessCodes ? { successCodes: draft.successCodes.trim() } : {}),
  };
}

export function OnlineServicesPage() {
  const [services, setServices] = useState<OnlineService[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingService, setEditingService] = useState<OnlineService | null>(null);
  const [formData, setFormData] = useState({
    name: '',
    urls: [] as ServiceTestUrlDraft[],
    enabled: true,
  });
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  const fetchServices = async () => {
    try {
      setLoading(true);
      const result = await api.get<OnlineService[]>('/api/online-services');
      setServices(Array.isArray(result) ? result : []);
      setError(null);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to load online services'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchServices();
  }, []);

  const defaultDraft = async (): Promise<ServiceTestUrlDraft> => {
    try {
      const settings = await api.get<ScannerSettings>('/api/settings');
      return makeDraft(settings.serviceProbeDeepEnabled !== false, Number(settings.serviceProbeBodyBytes) || 32768);
    } catch {
      return makeDraft();
    }
  };

  const openCreateDialog = async () => {
    setEditingService(null);
    setFormData({ name: '', urls: [await defaultDraft()], enabled: true });
    setFormError('');
    setDialogOpen(true);
  };

  const openEditDialog = (service: OnlineService) => {
    setEditingService(service);
    const urls = (service.testUrls || []).map(decodeTestUrl);
    setFormData({ name: service.name, urls: urls.length ? urls : [makeDraft()], enabled: service.isEnabled });
    setFormError('');
    setDialogOpen(true);
  };

  const updateUrl = (index: number, patch: Partial<ServiceTestUrlDraft>) => {
    setFormData((prev) => ({
      ...prev,
      urls: prev.urls.map((u, i) => (i === index ? { ...u, ...patch } : u)),
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const urls = formData.urls.map((u) => u.url.trim()).filter(Boolean);
    if (!formData.name.trim() || urls.length === 0) {
      setFormError('Name and at least one URL are required');
      return;
    }
    if (urls.some((url) => !url.startsWith('https://'))) {
      setFormError('All URLs must use https://');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        name: formData.name.trim(),
        testUrls: formData.urls.filter((u) => u.url.trim()).map(draftToPayload),
        isEnabled: formData.enabled,
      };
      if (editingService) {
        await api.put(`/api/online-services/${editingService.id}`, payload);
      } else {
        await api.post('/api/online-services', payload);
      }
      setDialogOpen(false);
      await fetchServices();
    } catch (err: unknown) {
      setFormError(getErrorMessage(err, 'Failed to save online service'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Delete this online service?')) return;
    try {
      await api.delete(`/api/online-services/${id}`);
      await fetchServices();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to delete online service'));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold">Online Services</h1>
          <p className="text-muted-foreground">Manage online service profiles and their deep-probe checks</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => void fetchServices()} disabled={loading}>
            <RefreshCw className={`mr-2 h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
            <DialogTrigger asChild>
              <Button onClick={() => void openCreateDialog()}>
                <Plus className="mr-2 h-4 w-4" />
                Add Service
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>{editingService ? 'Edit Online Service' : 'New Online Service'}</DialogTitle>
                <DialogDescription>Configure test URLs and deep-probe rules for this service</DialogDescription>
              </DialogHeader>
              <form onSubmit={handleSubmit}>
                <div className="grid gap-4 py-4">
                  {formError && (
                    <Alert variant="destructive" className="col-span-2">
                      <AlertDescription>{formError}</AlertDescription>
                    </Alert>
                  )}
                  <div className="space-y-2">
                    <Label htmlFor="name">Name</Label>
                    <Input
                      id="name"
                      value={formData.name}
                      onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                      placeholder="My Service"
                      disabled={submitting}
                    />
                  </div>

                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <Label>Test URLs</Label>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setFormData((prev) => ({ ...prev, urls: [...prev.urls, makeDraft()] }))}
                        disabled={submitting}
                      >
                        <PlusCircle className="mr-2 h-4 w-4" />
                        Add URL
                      </Button>
                    </div>
                    {formData.urls.map((u, i) => (
                      <div key={i} className="space-y-2 rounded-md border p-3">
                        <div className="flex items-center gap-2">
                          <Input
                            aria-label={`URL ${i + 1}`}
                            value={u.url}
                            onChange={(e) => updateUrl(i, { url: e.target.value })}
                            placeholder="https://example.com"
                            disabled={submitting}
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => setFormData((prev) => ({ ...prev, urls: prev.urls.filter((_, j) => j !== i) }))}
                            disabled={submitting}
                          >
                            <X className="h-4 w-4" />
                          </Button>
                        </div>
                        <div className="flex flex-wrap gap-4">
                          <label className="flex items-center gap-2 text-sm">
                            <input type="checkbox" checked={u.deepProbe} onChange={(e) => updateUrl(i, { deepProbe: e.target.checked })} disabled={submitting} />
                            Deep probe (read response body)
                          </label>
                          <label className="flex items-center gap-2 text-sm">
                            <input type="checkbox" checked={u.customBytes} onChange={(e) => updateUrl(i, { customBytes: e.target.checked })} disabled={submitting} />
                            Custom byte count
                          </label>
                          <label className="flex items-center gap-2">
                            <span className="text-sm">Bytes</span>
                            <Input
                              aria-label={`Body bytes ${i + 1}`}
                              type="number"
                              min="0"
                              max={MAX_BODY_BYTES}
                              className="w-28"
                              value={u.bodyBytes}
                              onChange={(e) => updateUrl(i, { bodyBytes: e.target.value })}
                              disabled={submitting || !u.customBytes}
                            />
                          </label>
                          <Input
                            id={`successCodes-${i}`}
                            aria-label={`Success codes ${i + 1}`}
                            value={u.successCodes}
                            onChange={(e) => updateUrl(i, { successCodes: e.target.value })}
                            placeholder="200,204 (empty = any 2xx)"
                            disabled={submitting || !u.customSuccessCodes}
                          />
                          <label className="flex items-center gap-2 text-xs">
                            <input
                              type="checkbox"
                              checked={u.customSuccessCodes}
                              onChange={(e) => updateUrl(i, { customSuccessCodes: e.target.checked })}
                              disabled={submitting}
                            />
                            Custom codes
                          </label>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center gap-2">
                    <Input
                      id="enabled"
                      type="checkbox"
                      checked={formData.enabled}
                      onChange={(e) => setFormData({ ...formData, enabled: e.target.checked })}
                    />
                    <Label htmlFor="enabled" className="mb-0">
                      Enabled
                    </Label>
                  </div>
                </div>
                <DialogFooter>
                  <Button type="button" variant="outline" onClick={() => setDialogOpen(false)} disabled={submitting}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={submitting}>
                    {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    {editingService ? 'Update' : 'Create'}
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

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>URLs</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-[100px]">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {services.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={4} className="text-center py-8 text-muted-foreground">
                    No online services yet. Click "Add Service" to get started.
                  </TableCell>
                </TableRow>
              ) : (
                services.map((service) => (
                  <TableRow key={service.id}>
                    <TableCell className="font-medium">{service.name}</TableCell>
                    <TableCell className="text-muted-foreground max-w-[400px]">
                      <div className="flex flex-wrap gap-1">
                        {(service.testUrls || []).map((value, i) => {
                          const url = typeof value === 'string' ? value : value.url;
                          const deep = typeof value === 'string' ? true : value.deepProbe !== false;
                          return (
                            <span key={i} className="text-xs px-2 py-0.5 bg-muted rounded truncate max-w-[220px]" title={url}>
                              {url}
                              {deep ? ' · deep' : ''}
                            </span>
                          );
                        })}
                      </div>
                    </TableCell>
                    <TableCell>
                      <span className={service.isEnabled ? 'text-green-600' : 'text-muted-foreground'}>
                        {service.isEnabled ? 'Enabled' : 'Disabled'}
                      </span>
                      {service.isDefault && <span className="ml-2 text-xs text-muted-foreground">Default</span>}
                    </TableCell>
                    <TableCell>
                      <div className="flex gap-1">
                        <Button variant="ghost" size="icon" onClick={() => openEditDialog(service)}>
                          <Edit className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="icon" onClick={() => void handleDelete(service.id)} className="text-destructive hover:text-destructive">
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
