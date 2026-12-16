/*
 * Copyright © 2019-2020 Cask Data, Inc.
 *
 * Licensed under the Apache License, Version 2.0 (the "License"); you may not
 * use this file except in compliance with the License. You may obtain a copy of
 * the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS, WITHOUT
 * WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied. See the
 * License for the specific language governing permissions and limitations under
 * the License.
 */

import memoize from 'lodash/memoize';
import { URL } from 'url';

export const REQUEST_ORIGIN_ROUTER = 'ROUTER';
export const REQUEST_ORIGIN_MARKET = 'MARKET';

const ALLOWED_ROUTER_METHODS = new Set([
  'GET',
  'POST',
  'PUT',
  'DELETE',
  'HEAD',
  'PATCH',
  'OPTIONS',
]);
const ALLOWED_MARKET_METHODS = new Set(['GET', 'HEAD']);
const URL_SCHEME_PREFIX_REGEX = /^[a-zA-Z][a-zA-Z\d+\-.]*:/;

function hasDisallowedUrlChars(value) {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || code === 0x5c) {
      return true;
    }
  }
  return false;
}

function hasInvalidDecodedSlashSubSegments(decoded) {
  const subSegments = decoded.split('/');
  for (let i = 0; i < subSegments.length; i++) {
    const subSegment = subSegments[i];
    if (!subSegment || subSegment === '.' || subSegment === '..') {
      return true;
    }
  }
  return false;
}

function buildSanitizedPathname(pathname, allowEncodedSlash = false) {
  const segments = pathname.split('/');
  const sanitizedSegments = [];
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    if (!segment) {
      sanitizedSegments.push('');
      continue;
    }
    let decoded;
    try {
      decoded = decodeURIComponent(segment);
    } catch (e) {
      return null;
    }
    if (
      decoded === '.' ||
      decoded === '..' ||
      decoded.indexOf('\\') !== -1 ||
      hasDisallowedUrlChars(decoded)
    ) {
      return null;
    }
    if (decoded.indexOf('/') !== -1) {
      if (!allowEncodedSlash || hasInvalidDecodedSlashSubSegments(decoded)) {
        return null;
      }
    }
    sanitizedSegments.push(encodeURIComponent(decoded).replace(/%3A/gi, ':'));
  }
  const rebuilt = sanitizedSegments.join('/');
  return rebuilt.startsWith('/') ? rebuilt : `/${rebuilt}`;
}

function buildSanitizedQuery(searchParams) {
  const encodedParams = [];
  searchParams.forEach((value, key) => {
    encodedParams.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
  });
  return encodedParams.join('&');
}

function buildSanitizedUrlFromParts(trustedOrigin, safePathname, parsedTarget) {
  const baseUrl = `${trustedOrigin}${safePathname}`;
  if (!parsedTarget.search) {
    return baseUrl;
  }
  const safeQuery = buildSanitizedQuery(parsedTarget.searchParams);
  return safeQuery ? `${baseUrl}?${safeQuery}` : baseUrl;
}

function getRouterHost(cdapConfig) {
  const routerhost = cdapConfig['router.server.address'],
    routerport =
      cdapConfig['ssl.external.enabled'] === 'true'
        ? cdapConfig['router.ssl.server.port']
        : cdapConfig['router.server.port'],
    routerprotocol = cdapConfig['ssl.external.enabled'] === 'true' ? 'https' : 'http';
  return `${routerprotocol}://${routerhost}:${routerport}`;
}

function getRouterOrigin(cdapConfig) {
  if (!cdapConfig) {
    return null;
  }
  const routerhost = cdapConfig['router.server.address'];
  const routerport =
    cdapConfig['ssl.external.enabled'] === 'true'
      ? cdapConfig['router.ssl.server.port']
      : cdapConfig['router.server.port'];
  if (!routerhost || !routerport) {
    return null;
  }
  try {
    const parsedRouter = new URL(getRouterHost(cdapConfig));
    if (
      (parsedRouter.protocol !== 'http:' && parsedRouter.protocol !== 'https:') ||
      parsedRouter.username ||
      parsedRouter.password
    ) {
      return null;
    }
    return parsedRouter.origin;
  } catch (e) {
    return null;
  }
}

function extractMarketUrls(cdapConfig) {
  if (!cdapConfig) {
    return [];
  }
  const defaultMarketUrl = cdapConfig['market.base.url'];
  let marketUrls = cdapConfig['market.base.urls'];
  if (!defaultMarketUrl && !marketUrls) {
    return [];
  }
  if (defaultMarketUrl && !marketUrls) {
    return [defaultMarketUrl];
  }
  marketUrls = marketUrls.split('+').filter((url) => url !== '');
  let filteredMarketUrls;
  if (!defaultMarketUrl) {
    filteredMarketUrls = marketUrls;
  } else {
    filteredMarketUrls = marketUrls.filter((element) => element !== defaultMarketUrl);
    filteredMarketUrls.splice(0, 0, defaultMarketUrl);
  }
  // Make sure the default CDAP market is the first market.
  return filteredMarketUrls;
}

export const getMarketUrls = memoize(extractMarketUrls);

export function normalizeMarketUrl(cdapConfig, targetUrl) {
  if (
    !cdapConfig ||
    typeof targetUrl !== 'string' ||
    !targetUrl ||
    hasDisallowedUrlChars(targetUrl)
  ) {
    return null;
  }

  let parsedTarget;
  try {
    parsedTarget = new URL(targetUrl);
  } catch (e) {
    return null;
  }

  if (
    (parsedTarget.protocol !== 'http:' && parsedTarget.protocol !== 'https:') ||
    parsedTarget.username ||
    parsedTarget.password
  ) {
    return null;
  }

  const safePathname = buildSanitizedPathname(parsedTarget.pathname);
  if (!safePathname) {
    return null;
  }

  const marketUrls = getMarketUrls(cdapConfig);
  for (let i = 0; i < marketUrls.length; i++) {
    const marketUrl = marketUrls[i];
    if (typeof marketUrl !== 'string' || !marketUrl) {
      continue;
    }
    let parsedMarket;
    try {
      parsedMarket = new URL(marketUrl);
    } catch (e) {
      continue;
    }
    if (parsedTarget.origin !== parsedMarket.origin) {
      continue;
    }
    const normalizedMarketPath = parsedMarket.pathname.replace(/\/+$/, '');
    if (
      normalizedMarketPath === '' ||
      safePathname === normalizedMarketPath ||
      safePathname.startsWith(`${normalizedMarketPath}/`)
    ) {
      return buildSanitizedUrlFromParts(parsedMarket.origin, safePathname, parsedTarget);
    }
  }
  return null;
}

export function normalizeRouterUrl(cdapConfig, rawPath) {
  if (!cdapConfig || typeof rawPath !== 'string' || !rawPath || hasDisallowedUrlChars(rawPath)) {
    return null;
  }
  if (URL_SCHEME_PREFIX_REGEX.test(rawPath)) {
    return null;
  }
  const queryOrHashIdx = rawPath.search(/[?#]/);
  const rawPathname = queryOrHashIdx === -1 ? rawPath : rawPath.slice(0, queryOrHashIdx);
  if (!buildSanitizedPathname(rawPathname, true)) {
    return null;
  }
  const routerOrigin = getRouterOrigin(cdapConfig);
  if (!routerOrigin) {
    return null;
  }
  const strippedPath = rawPath[0] === '/' ? rawPath.slice(1) : rawPath;
  let parsedTarget;
  try {
    parsedTarget = new URL(`${getRouterHost(cdapConfig)}/${strippedPath}`);
  } catch (e) {
    return null;
  }
  if (
    parsedTarget.origin !== routerOrigin ||
    (parsedTarget.protocol !== 'http:' && parsedTarget.protocol !== 'https:') ||
    parsedTarget.username ||
    parsedTarget.password
  ) {
    return null;
  }
  const safePathname = buildSanitizedPathname(parsedTarget.pathname, true);
  if (!safePathname) {
    return null;
  }
  return buildSanitizedUrlFromParts(routerOrigin, safePathname, parsedTarget);
}

export function validateHttpMethod(method, origin = REQUEST_ORIGIN_ROUTER) {
  if (typeof method !== 'string' || !method) {
    return null;
  }
  const normalizedMethod = method.toUpperCase();
  const allowedMethods =
    origin === REQUEST_ORIGIN_MARKET ? ALLOWED_MARKET_METHODS : ALLOWED_ROUTER_METHODS;
  if (!allowedMethods.has(normalizedMethod)) {
    return null;
  }
  return normalizedMethod;
}

export function isAllowedRedirectTarget(cdapConfig, origin, currentUrl, locationHeader) {
  if (
    !cdapConfig ||
    typeof locationHeader !== 'string' ||
    !locationHeader ||
    hasDisallowedUrlChars(locationHeader)
  ) {
    return false;
  }
  if (origin !== REQUEST_ORIGIN_ROUTER && origin !== REQUEST_ORIGIN_MARKET) {
    return false;
  }
  let resolved;
  try {
    resolved = new URL(locationHeader, currentUrl);
  } catch (e) {
    return false;
  }
  if (
    (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') ||
    resolved.username ||
    resolved.password
  ) {
    return false;
  }
  if (origin === REQUEST_ORIGIN_MARKET) {
    return normalizeMarketUrl(cdapConfig, resolved.href) !== null;
  }
  const routerOrigin = getRouterOrigin(cdapConfig);
  return routerOrigin !== null && resolved.origin === routerOrigin;
}

export function createSafeRedirectValidator(cdapConfig, origin, initialUrl) {
  return function validateRedirect(response) {
    const locationHeader = response && response.headers && response.headers.location;
    const currentUrl =
      (this && this.uri && this.uri.href) ||
      (response && response.request && response.request.uri && response.request.uri.href) ||
      initialUrl;
    return isAllowedRedirectTarget(cdapConfig, origin, currentUrl, locationHeader);
  };
}

export function isVerifiedMarketHost(cdapConfig, url) {
  return normalizeMarketUrl(cdapConfig, url) !== null;
}

export function constructUrl(cdapConfig, path, origin = REQUEST_ORIGIN_ROUTER) {
  if (!cdapConfig) {
    return null;
  }
  path = path && path[0] === '/' ? path.slice(1) : path;
  if (origin === REQUEST_ORIGIN_MARKET) {
    return path;
  }
  return `${getRouterHost(cdapConfig)}/${path}`;
}

export function deconstructUrl(cdapConfig, url, origin = REQUEST_ORIGIN_ROUTER) {
  if (typeof url !== 'string') {
    return url;
  }
  if (origin === REQUEST_ORIGIN_MARKET) {
    return url;
  }
  const baseUrl = getRouterHost(cdapConfig);
  let relativePath = '';
  if (url.startsWith(baseUrl)) {
    relativePath = url.replace(baseUrl, '');
  } else {
    const routerOrigin = getRouterOrigin(cdapConfig);
    if (routerOrigin && url.startsWith(routerOrigin)) {
      relativePath = url.slice(routerOrigin.length);
    } else {
      relativePath = url.replace(baseUrl, '');
    }
  }
  return relativePath.startsWith('/') ? relativePath : `/${relativePath}`;
}

// The following are valid backendPath patterns for logs

// Pipeline run Logs: /v3/namespaces/:namespace/apps/:appid/:programType/:programName/runs/:runid/logs/[prev | next]
// Preview logs: /v3/namespaces/:namespace/previews/:previewId/logs/[prev | next]
// System service logs: /v3/system/services/:serviceName/logs/[prev | next]
// Program logs: /v3/namespaces/:namespace/apps/:appid/:programType/:programId/logs/[prev | next]

// Allowed query params on these endpoints:
// start: number
// stop: number
// escape: boolean
// filter: string
// format: string
// suppress: string[]
// max: number
// fromOffset: string

// any other backend paths will be blocked from being served when called with the /downloadLogs endpoint

const SAFE_PATH_PARAM = '[\\p{L}\\p{N}_.-]+';

const LOGS_PATH_REGEXES = [
  new RegExp(`^/v3/namespaces/${SAFE_PATH_PARAM}/apps/${SAFE_PATH_PARAM}/${SAFE_PATH_PARAM}/${SAFE_PATH_PARAM}/(?:runs/${SAFE_PATH_PARAM}/)?logs(?:/(?:prev|next))?$`, 'u'),
  new RegExp(`^/v3/namespaces/${SAFE_PATH_PARAM}/previews/${SAFE_PATH_PARAM}/logs(?:/(?:prev|next))?$`, 'u'),
  new RegExp(`^/v3/system/services/${SAFE_PATH_PARAM}/logs(?:/(?:prev|next))?$`, 'u')
];


const ALLOWED_QUERY_PARAMS = [
  'start',
  'stop',
  'escape',
  'filter',
  'format',
  'suppress',
  'max',
  'fromOffset'
];

export function validateLogsPath(backendPath) {
  if (!backendPath || typeof backendPath !== 'string' || !backendPath.startsWith('/v3/')) {
    return false;
  }

  const queryIndex = backendPath.indexOf('?');
  let pathPart = backendPath;
  let queryPart = '';
  if (queryIndex !== -1) {
    pathPart = backendPath.substring(0, queryIndex);
    queryPart = backendPath.substring(queryIndex + 1);
  }

  const segments = pathPart.split('/').map((seg) => seg.trim()).filter(Boolean);
  if (segments.indexOf('.') !== -1 || segments.indexOf('..') !== -1) {
    return false;
  }

  const isValidPath = LOGS_PATH_REGEXES.some((regex) => regex.test(pathPart));
  if (!isValidPath) {
    return false;
  }

  if (queryPart) {
    const searchParams = new URLSearchParams(queryPart);
    for (const key of searchParams.keys()) {
      if (ALLOWED_QUERY_PARAMS.indexOf(key) === -1) {
        return false;
      }
    }
  }

  return true;
}
