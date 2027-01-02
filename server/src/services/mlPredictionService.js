'use strict';

const logger = require('../utils/logger');

const DEFAULT_ML_API_URL = 'http://127.0.0.1:8000';
const REQUEST_TIMEOUT_MS = 5000;
const DEFAULT_RETRY_AFTER_SECONDS = 60;
const MAX_RETRY_AFTER_SECONDS = 300;

function getMlApiUrl() {
  return (process.env.ML_API_URL || DEFAULT_ML_API_URL).replace(/\/$/, '');
}

function getRetryAfterSeconds(response) {
  const header = response.headers?.get?.('retry-after');
  if (!header) return DEFAULT_RETRY_AFTER_SECONDS;

  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(Math.ceil(seconds), MAX_RETRY_AFTER_SECONDS);
  }

  const retryAt = Date.parse(header);
  if (Number.isFinite(retryAt)) {
    const remainingSeconds = Math.ceil((retryAt - Date.now()) / 1000);
    if (remainingSeconds > 0) {
      return Math.min(remainingSeconds, MAX_RETRY_AFTER_SECONDS);
    }
  }

  return DEFAULT_RETRY_AFTER_SECONDS;
}

function createRetryableUnavailableError(message, retryAfterSeconds = DEFAULT_RETRY_AFTER_SECONDS) {
  const error = new Error(message);
  error.statusCode = 503;
  error.retryAfterSeconds = retryAfterSeconds;
  return error;
}

function createPredictionHttpError(response) {
  if (response.status === 429) {
    const error = new Error(
      'The ML prediction service may be waking from idle or temporarily rate-limited. Please retry in about 1 minute.'
    );
    error.statusCode = 503;
    error.retryAfterSeconds = getRetryAfterSeconds(response);
    return error;
  }

  const error = new Error('ML prediction service is temporarily unavailable.');
  error.statusCode = response.status >= 500 ? 503 : 502;
  return error;
}

function assertResponseLocation(payload, locationId) {
  if (locationId != null && payload.location_id !== locationId) {
    throw createRetryableUnavailableError('ML forecast scope could not be verified.');
  }
  return payload;
}

async function requestPrediction(features) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(`${getMlApiUrl()}/predict`, {
      method: 'POST',
      ...(process.env.CROWDCAST_CLOUD_STAGING_RUNTIME === '1' ? { redirect: 'error' } : {}),
      headers: {
        'Content-Type': 'application/json',
        ...(process.env.ML_API_KEY ? { 'X-ML-API-Key': process.env.ML_API_KEY } : {}),
      },
      body: JSON.stringify(features),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw createPredictionHttpError(response);
    }

    const payload = await response.json().catch(() => ({}));
    return assertResponseLocation(payload, features.location_id);
  } catch (error) {
    if (error.name === 'AbortError') {
      throw createRetryableUnavailableError(
        'ML prediction service timed out, possibly while waking from idle. Please retry in about 1 minute.'
      );
    }
    if (error.code === 'ECONNREFUSED' || error.cause?.code === 'ECONNREFUSED') {
      throw createRetryableUnavailableError(
        'Visitor-flow prediction service is waking or temporarily unavailable. Please retry in about 1 minute.'
      );
    }
    if (error.statusCode) {
      throw error;
    }
    throw createRetryableUnavailableError(
      'Unable to reach the visitor-flow prediction service. Please retry in about 1 minute.'
    );
  } finally {
    clearTimeout(timeout);
  }
}

async function requestPeakPeriods({ date, limit = 5, locationId = null } = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const params = new URLSearchParams();
  if (date) params.set('date', date);
  params.set('limit', String(limit));
  if (locationId != null) params.set('location_id', locationId);

  try {
    const response = await fetch(`${getMlApiUrl()}/peak-periods?${params.toString()}`, {
      method: 'GET',
      ...(process.env.CROWDCAST_CLOUD_STAGING_RUNTIME === '1' ? { redirect: 'error' } : {}),
      headers: {
        ...(process.env.ML_API_KEY ? { 'X-ML-API-Key': process.env.ML_API_KEY } : {}),
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      if (response.status === 429) {
        const error = new Error(
          'The ML peak-period forecast service may be waking from idle or temporarily rate-limited. Please retry in about 1 minute.'
        );
        error.statusCode = 503;
        error.retryAfterSeconds = getRetryAfterSeconds(response);
        throw error;
      }

      const error = new Error('ML peak-period forecast service is temporarily unavailable.');
      error.statusCode = response.status >= 500 ? 503 : 502;
      throw error;
    }
    const payload = await response.json().catch(() => ({}));
    return assertResponseLocation(payload, locationId);
  } catch (error) {
    if (error.name === 'AbortError') {
      throw createRetryableUnavailableError(
        'ML peak-period forecast service timed out, possibly while waking from idle. Please retry in about 1 minute.'
      );
    }
    if (error.statusCode) throw error;
    throw createRetryableUnavailableError(
      'Unable to reach the ML peak-period forecast service. Please retry in about 1 minute.'
    );
  } finally {
    clearTimeout(timeout);
  }
}

// Observe the existing client contract without exposing request or response data.
function observeMlRequest(operation, request) {
  return async (...args) => {
    const startedAt = process.hrtime.bigint();
    let outcome = 'failed';
    try {
      const result = await request(...args);
      outcome = 'response_received';
      return result;
    } catch (error) {
      if (error?.statusCode === 503) outcome = 'unavailable';
      throw error;
    } finally {
      // Telemetry must not mask the original result or error.
      try {
        logger[outcome === 'response_received' ? 'info' : 'warn']('ml.request_completed', {
          operation,
          outcome,
          durationMs: Math.round(Number(process.hrtime.bigint() - startedAt) / 1e4) / 100,
        });
      } catch { /* best-effort logging */ }
    }
  };
}

module.exports = {
  requestPrediction: observeMlRequest('prediction', requestPrediction),
  requestPeakPeriods: observeMlRequest('peak_periods', requestPeakPeriods),
  getMlApiUrl,
  getRetryAfterSeconds,
  REQUEST_TIMEOUT_MS,
  DEFAULT_RETRY_AFTER_SECONDS,
};
