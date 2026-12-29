import axios from 'axios';
import { venuePath } from '../utils/venueContext';

const BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';

let getAuthToken = null;

export function setAuthTokenGetter(getToken) {
  getAuthToken = getToken;
}

const api = axios.create({
  baseURL: `${BASE_URL}/api`,
  headers: { 'Content-Type': 'application/json' },
  timeout: 15000,
});

api.interceptors.request.use(async (config) => {
  if (!config.platformScoped && getAuthToken) {
    const token = await getAuthToken();
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
  }
  return config;
});

api.interceptors.response.use(
  (response) => response.data,
  (error) => {
    const message =
      error.response?.data?.message ||
      error.response?.data?.errors?.[0]?.msg ||
      'Unable to connect to the server. Please try again.';
    const err = new Error(message);
    err.status = error.response?.status;
    err.errors = error.response?.data?.errors;
    return Promise.reject(err);
  }
);

export const venuesApi = {
  list: signal => api.get('/venues', { signal }),
  get: (slug, signal) => api.get(venuePath(slug), { signal }),
};

export const slotsApi = {
  list: (date, slug, signal) => api.get(venuePath(slug, '/slots'), { params: date ? { date } : {}, signal }),
  get: (id, slug) => api.get(venuePath(slug, `/slots/${id}`)),
  create: (data) => api.post('/slots', data),
  updateStatus: (id, status) => api.patch(`/slots/${id}/status`, { status }),
};

export const predictionApi = {
  captureSnapshot: (slotId) => api.post(`/predictions/slots/${slotId}/snapshot`),
  getAccuracy: (from, to, signal) => api.get('/predictions/accuracy', { params: { from, to }, signal }),
  getSlotPrediction: (slotId, signal) => api.get(`/predictions/slots/${slotId}`, { signal }),
  getPeakPeriods: (date, limit = 5, signal) => api.get('/predictions/peak-periods', {
    params: { ...(date ? { date } : {}), limit }, signal,
  }),
};

export const visitorsApi = {
  register: (data, slug) => api.post(venuePath(slug, '/visitors'), data),
};

export const schoolGroupsApi = {
  register: (data, slug) => api.post(venuePath(slug, '/school-groups'), data),
};

export const bookingsApi = {
  requestManagementLink: (ref, slug) => api.post(venuePath(slug, `/bookings/${ref}/management-link`)),
  get: (ref, managementToken, slug) => api.get(venuePath(slug, `/bookings/${ref}`), {
    headers: managementToken ? { 'X-Booking-Management-Token': managementToken } : {},
  }),
  cancel: (ref, managementToken, slug) => api.patch(venuePath(slug, `/bookings/${ref}/cancel`), {}, {
    headers: managementToken ? { 'X-Booking-Management-Token': managementToken } : {},
  }),
  reschedule: (ref, new_slot_id, managementToken, slug) => api.patch(
    venuePath(slug, `/bookings/${ref}/reschedule`),
    { new_slot_id },
    { headers: managementToken ? { 'X-Booking-Management-Token': managementToken } : {} },
  ),
};

export const ticketsApi = {
  get: (confirmationCode, slug, signal) => api.get(venuePath(slug, `/tickets/${confirmationCode}`), { signal }),
};

export const visitEventsApi = {
  verifyTicket: (data) => api.post('/visit-events/verify-ticket', data),
  record: (data) => api.post('/visit-events', data),
  getBookingEvents: (ref) => api.get(`/visit-events/${ref}`),
  getLiveCrowd: (date) => api.get('/visit-events/crowd', { params: date ? { date } : {} }),
};

export const authApi = {
  me: () => api.get('/auth/me'),
};

export const dashboardApi = {
  getSummary: (date, signal) => api.get('/dashboard/summary', { params: { date }, signal }),
};

export const analyticsApi = {
  getSummary: (from, to, signal) => api.get('/analytics/summary', { params: { from, to }, signal }),
};

export const notificationsApi = {
  list: ({ status, limit, page, providerMessageId, signal } = {}) =>
    api.get('/notifications', { params: { status, limit, page, providerMessageId }, signal }),
  getStats: (signal) => api.get('/notifications/stats', { signal }),
  getReconciliation: (signal) => api.get('/notifications/reconciliation', { signal }),
  listReconciliationItems: (page, signal) => api.get('/notifications/reconciliation/items', { params: { page, limit: 10 }, signal }),
  requeue: (notificationId) => api.post(`/notifications/${notificationId}/requeue`),
};

// Platform calls bind to the current Clerk session explicitly. Never fall back
// to the mutable global token getter if the scoped token is missing.
export function createPlatformApi(getToken) {
  async function call(method, url, { data, params, signal } = {}) {
    const token = await getToken();
    if (signal?.aborted) throw new Error('Request canceled.');
    if (!token) throw Object.assign(new Error('Authentication required.'), { status: 401 });
    return api.request({ method, url: '/platform' + url, data, params, signal,
      platformScoped: true, headers: { Authorization: `Bearer ${token}` } });
  }
  return {
    me: signal => call('get', '/me', { signal }),
    summary: signal => call('get', '/summary', { signal }),
    readiness: signal => call('get', '/readiness', { signal }),
    locations: (params, signal) => call('get', '/locations', { params, signal }),
    audit: (params, signal) => call('get', '/audit', { params, signal }),
    create: (data, signal) => call('post', '/locations', { data, signal }),
    verify: (id, organizationId, signal) => call('post', `/locations/${id}/organization`, { data: { organizationId }, signal }),
    suspend: (id, signal) => call('post', `/locations/${id}/suspend`, { data: {}, signal }),
    resume: (id, signal) => call('post', `/locations/${id}/resume`, { data: {}, signal }),
    preview: (id, signal) => call('post', `/locations/${id}/invitation-preview`, { data: {}, signal }),
    providerOperations: (id, params, signal) => call('get', `/locations/${id}/provider-operations`, { params, signal }),
    provision: (id, signal) => call('post', `/locations/${id}/provision-organization`, { data:{confirm:'create-test-organization'}, signal }),
    invite: (id, role, email, signal) => call('post', `/locations/${id}/${role === 'admin' ? 'admin' : 'staff'}-invitation`, { data:{email,confirm:'send-test-invitation'}, signal }),
    reconcile: (id, operationId, providerId, signal) => call('post', `/locations/${id}/provider-operations/${operationId}/reconcile`, { data:providerId?{providerId}:{}, signal }),
    revoke: (id, operationId, signal) => call('post', `/locations/${id}/provider-operations/${operationId}/revoke`, { data:{confirm:'revoke-test-invitation'}, signal }),
  };
}

export default api;
