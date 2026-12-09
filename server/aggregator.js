// @ts-nocheck
/*
 * Copyright © 2015-2020 Cask Data, Inc.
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

import request from 'request';
import fs from 'fs';
import path from 'path';
import log4js from 'log4js';
import isPlainObject from 'lodash/isPlainObject';
import {
  REQUEST_ORIGIN_ROUTER,
  REQUEST_ORIGIN_MARKET,
  deconstructUrl,
  normalizeMarketUrl,
  normalizeRouterUrl,
  validateHttpMethod,
  createSafeRedirectValidator,
} from 'server/url-helper';
import * as sessionToken from 'server/token';
import { stripAuthHeadersInProxyMode } from 'server/express';
const log = log4js.getLogger('default');

const ALLOWED_REQUEST_HEADERS = new Set([
  'accept',
  'accept-encoding',
  'accept-language',
  'cache-control',
  'content-type',
  'if-modified-since',
  'if-none-match',
  'x-requested-with',
]);

const FORBIDDEN_REQUEST_OPTIONS = [
  'uri',
  'baseUrl',
  'proxy',
  'har',
  'socketPath',
  'host',
  'hostname',
  'port',
  'protocol',
  'tunnel',
  'localAddress',
  'agent',
  'agentClass',
  'agentOptions',
  'pool',
  'forever',
  'auth',
  'oauth',
  'aws',
  'hawk',
  'jar',
  'ca',
  'cert',
  'key',
  'pfx',
  'passphrase',
  'rejectUnauthorized',
  'strictSSL',
  'followRedirect',
  'followAllRedirects',
  'followOriginalHttpMethod',
  'maxRedirects',
  'qsStringifyOptions',
  'qsParseOptions',
  'useQuerystring',
];

const SAFE_TEMPLATE_ID_REGEX = /^[A-Za-z0-9._-]+$/;

function hasHeaderCrlf(value) {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code === 0x0d || code === 0x0a || code === 0x00) {
      return true;
    }
  }
  return false;
}

function isSafeTemplateSegment(value) {
  return (
    typeof value === 'string' &&
    SAFE_TEMPLATE_ID_REGEX.test(value) &&
    value !== '.' &&
    value !== '..'
  );
}

/**
 * Validates an incoming WebSocket resource descriptor and constructs a fresh,
 * strictly allowlisted options object for the outbound HTTP client.
 *
 * Never passes the raw client resource object directly to `request`, preventing
 * client-controlled option injection (such as `uri`, `proxy`, `baseUrl`, `har`,
 * or arbitrary `requestOrigin` / header spoofing).
 */
export function buildOutboundRequestOptions(cdapConfig, connection, resource) {
  if (!isPlainObject(resource)) {
    return { error: new Error('invalid request resource'), statusCode: 400 };
  }

  for (let i = 0; i < FORBIDDEN_REQUEST_OPTIONS.length; i++) {
    const forbiddenKey = FORBIDDEN_REQUEST_OPTIONS[i];
    if (
      Object.prototype.hasOwnProperty.call(resource, forbiddenKey) &&
      resource[forbiddenKey] !== undefined
    ) {
      return { error: new Error('invalid request option'), statusCode: 403 };
    }
  }

  let requestOrigin;
  if (
    resource.requestOrigin === undefined ||
    resource.requestOrigin === null ||
    resource.requestOrigin === ''
  ) {
    requestOrigin = REQUEST_ORIGIN_ROUTER;
  } else if (
    resource.requestOrigin === REQUEST_ORIGIN_ROUTER ||
    resource.requestOrigin === REQUEST_ORIGIN_MARKET
  ) {
    requestOrigin = resource.requestOrigin;
  } else {
    return { error: new Error('invalid request origin'), statusCode: 403 };
  }

  const validatedUrl =
    requestOrigin === REQUEST_ORIGIN_MARKET
      ? normalizeMarketUrl(cdapConfig, resource.url)
      : normalizeRouterUrl(cdapConfig, resource.url);

  if (!validatedUrl) {
    const errorMsg =
      requestOrigin === REQUEST_ORIGIN_MARKET ? 'invalid market request' : 'invalid router request';
    return { error: new Error(errorMsg), statusCode: 403 };
  }

  const rawMethod = resource.method === undefined ? 'GET' : resource.method;
  const method = validateHttpMethod(rawMethod, requestOrigin);
  if (!method) {
    return { error: new Error('invalid request method'), statusCode: 400 };
  }

  const requestOptions = {
    url: validatedUrl,
    method: method,
    headers: {},
    followRedirect: createSafeRedirectValidator(cdapConfig, requestOrigin, validatedUrl),
  };

  if (resource.json !== undefined) {
    if (typeof resource.json !== 'boolean') {
      return { error: new Error('invalid json option'), statusCode: 400 };
    }
    requestOptions.json = resource.json;
  }

  if (resource.body !== undefined) {
    if (requestOptions.json === true || typeof resource.body === 'string') {
      requestOptions.body = resource.body;
    } else {
      return { error: new Error('invalid request body'), statusCode: 400 };
    }
  }

  if (resource.qs !== undefined) {
    if (!isPlainObject(resource.qs)) {
      return { error: new Error('invalid query parameters'), statusCode: 400 };
    }
    const sanitizedQs = {};
    const qsKeys = Object.keys(resource.qs);
    for (let i = 0; i < qsKeys.length; i++) {
      const qsKey = qsKeys[i];
      if (qsKey === '__proto__' || qsKey === 'constructor' || qsKey === 'prototype') {
        continue;
      }
      const qsVal = resource.qs[qsKey];
      if (typeof qsVal === 'string' || typeof qsVal === 'number' || typeof qsVal === 'boolean') {
        sanitizedQs[qsKey] = qsVal;
      } else if (
        Array.isArray(qsVal) &&
        qsVal.every(
          (item) =>
            typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean'
        )
      ) {
        sanitizedQs[qsKey] = qsVal.slice();
      } else if (qsVal !== undefined) {
        return { error: new Error('invalid query parameter value'), statusCode: 400 };
      }
    }
    requestOptions.qs = sanitizedQs;
  }

  const userIdHeader = cdapConfig['security.authentication.proxy.user.identity.header'];
  const lowerUserIdHeader = typeof userIdHeader === 'string' ? userIdHeader.toLowerCase() : null;
  const headers = {};

  if (resource.headers !== undefined && resource.headers !== null) {
    if (!isPlainObject(resource.headers)) {
      return { error: new Error('invalid request headers'), statusCode: 400 };
    }
    const headerKeys = Object.keys(resource.headers);
    for (let i = 0; i < headerKeys.length; i++) {
      const rawKey = headerKeys[i];
      const lowerKey = rawKey.toLowerCase();
      if (!ALLOWED_REQUEST_HEADERS.has(lowerKey)) {
        continue;
      }
      if (lowerUserIdHeader && lowerKey === lowerUserIdHeader) {
        continue;
      }
      const rawVal = resource.headers[rawKey];
      if (typeof rawVal !== 'string' && typeof rawVal !== 'number') {
        continue;
      }
      const strVal = String(rawVal);
      if (hasHeaderCrlf(strVal)) {
        return { error: new Error('invalid request header value'), statusCode: 400 };
      }
      headers[lowerKey] = strVal;
    }
  }

  if (requestOrigin === REQUEST_ORIGIN_ROUTER) {
    if (connection && connection.authToken) {
      headers.Authorization = connection.authToken;
    }
    if (userIdHeader && connection && connection.userid) {
      headers[userIdHeader] = connection.userid;
    }
  }

  requestOptions.headers = headers;

  const responseResource = {
    id: resource.id,
    method: method,
    url: validatedUrl,
    requestOrigin: requestOrigin,
    suppressErrors: Boolean(resource.suppressErrors),
    startTs: Date.now(),
  };

  return { requestOptions, responseResource };
}

/**
 * Aggregator
 * receives resourceObj, aggregate them,
 * and send poll responses back through socket
 *
 * @param {Object} SockJS connection
 */
function Aggregator(conn, cdapConfig, requestClient = request) {
  // make 'new' optional
  if (!(this instanceof Aggregator)) {
    return new Aggregator(conn, cdapConfig, requestClient);
  }
  this.cdapConfig = cdapConfig;
  this.connection = conn;
  this.requestClient = requestClient;

  this.initializeEventListeners();
  this.isSessionValid = false;
}

Aggregator.prototype.stripAuthHeaderInProxyMode = stripAuthHeadersInProxyMode;

Aggregator.prototype.initializeEventListeners = function() {
  /**
   * Handler for data from client via websocket connection
   * Checks for the session token in the first message.
   * If valid sets the isSessionValid flag to true and proceeds to skip
   * validations for subsequent messages.
   */
  this.connection.on('data', (message) => {
    if (this.isSessionValid) {
      return onSocketData.call(this, message);
    }
    if (!this.validateSession(message)) {
      return;
    }
    this.isSessionValid = true;
    onSocketData.call(this, message);
  });
  this.connection.on('close', onSocketClose.bind(this));
};

Aggregator.prototype.validateSession = function(message) {
  let messageJSON;
  try {
    /**
     * Closes the connection if the session is not valid.
     */
    messageJSON = JSON.parse(message);
    if (!isPlainObject(messageJSON)) {
      log.error('Found invalid websocket message payload. Closing websocket connection');
      this.connection.end();
      onSocketClose.call(this);
      return false;
    }
    let authToken = '';
    if (
      messageJSON.resource &&
      messageJSON.resource.headers &&
      messageJSON.resource.headers.Authorization
    ) {
      authToken = messageJSON.resource.headers.Authorization;
    }
    if (!sessionToken.validateToken(messageJSON.sessionToken, this.cdapConfig, log, authToken)) {
      log.error('Found invalid session token. Closing websocket connection');
      this.connection.end();
      onSocketClose.call(this);
      return false;
    }
  } catch (e) {
    log.error('Unable to parse message : ' + e);
    return false;
  }
  return true;
};

/**
 * Pushes the ETL Application configuration for templates and plugins to the
 * FE. These configurations are UI specific and hences need to be supported
 * here.
 */
Aggregator.prototype.pushConfiguration = function(resource) {
  var templateid = resource && resource.templateid;
  var pluginid = resource && resource.pluginid;
  var safeResource = {
    id: resource && resource.id,
    templateid: templateid,
    pluginid: pluginid,
    suppressErrors: Boolean(resource && resource.suppressErrors),
  };
  if (!isSafeTemplateSegment(templateid) || !isSafeTemplateSegment(pluginid)) {
    this.connection.write(
      JSON.stringify({
        resource: this.stripAuthHeaderInProxyMode(this.cdapConfig, safeResource),
        statusCode: 400,
        response: 'INVALID_TEMPLATE_CONFIG_REQUEST',
      })
    );
    return;
  }

  var configString;
  var config = {};
  var statusCode = 404;
  var filePaths = [];
  var isConfigSemanticsValid;
  var templatesRoot = path.resolve(__dirname, '..', 'templates');
  var candidatePaths = [
    path.resolve(templatesRoot, templateid, pluginid + '.json'),
    path.resolve(templatesRoot, 'common', pluginid + '.json'),
  ];
  for (var idx = 0; idx < candidatePaths.length; idx++) {
    if (candidatePaths[idx].startsWith(templatesRoot + path.sep)) {
      filePaths.push(candidatePaths[idx]);
    }
  }
  var i,
    paths = filePaths.length;
  var fileFound = false;

  // Check if the configuration is present within the plugin for a template
  for (i = 0; i < paths; i++) {
    try {
      configString = fs.readFileSync(filePaths[i], 'utf8');
      statusCode = 200;
      fileFound = true;
      break;
    } catch (e) {
      if (e.code === 'ENOENT') {
        fileFound = false;
      }
    }
  }
  if (!fileFound) {
    statusCode = 404;
    config = 'NO_JSON_FOUND';
  } else {
    try {
      config = JSON.parse(configString);
      statusCode = 200;
    } catch (e) {
      statusCode = 500;
      config = 'CONFIG_SYNTAX_JSON_ERROR';
    }
  }

  if (statusCode === 200 && !(config.metadata && config.metadata['spec-version'])) {
    isConfigSemanticsValid = validateSemanticsOfConfigJSON(config);
    if (!isConfigSemanticsValid) {
      statusCode = 500;
      config = 'CONFIG_SEMANTICS_JSON_ERROR';
    }
  }

  this.connection.write(
    JSON.stringify({
      resource: this.stripAuthHeaderInProxyMode(this.cdapConfig, safeResource),
      statusCode: statusCode,
      response: config,
    })
  );
};

function validateSemanticsOfConfigJSON(config) {
  var groups = config.groups.position;
  var groupsMap = config.groups;
  var i, j;
  var isValid = true;
  var fields, fieldsMap;

  for (i = 0; i < groups.length; i++) {
    if (!groupsMap[groups[i]] || !isValid) {
      isValid = false;
      break;
    }

    fields = groupsMap[groups[i]].position;
    fieldsMap = groupsMap[groups[i]].fields;

    if (!fields || !fieldsMap) {
      isValid = false;
    } else {
      for (j = 0; j < fields.length; j++) {
        if (!fieldsMap[fields[j]]) {
          isValid = false;
          break;
        }
      }
    }
  }

  return isValid;
}

/**
 * Helps avoid sending certain properties to the browser (meta attributes used only in the node server)
 */
function stripResource(key, value) {
  // note that 'stop' is not the stop timestamp, but rather a stop flag/signal (unlike the startTs)
  if (key === 'timerId' || key === 'startTs' || key === 'stop') {
    return undefined;
  }
  return value;
}

/**
 * @private emitResponse
 *
 * sends data back to the client through socket
 *
 * @param  {object} resource that was requested
 * @param  {error|null} error
 * @param  {object} response
 * @param  {string} body
 */
function emitResponse(resource, error, response, body) {
  var timeDiff = Date.now() - resource.startTs;
  let authMode = this.cdapConfig['security.authentication.mode'];
  /**
   * In proxy mode, we stub the 401 response from backend with 500.
   * This is because the proxy is still using an auth token that is expired.
   * The client (broweser UI) does not understand this and will redirect to login page
   * But since security is not enabled from a ui perspective it will again redirect
   * to the destination page causing an infinite loop.
   *
   * This is to break the cycle. This will never happen in an ideal case. This is an
   * escape hatch when we go to the worst case.
   * @param {*} response - response from backend
   */
  const getResponseCode = (response) => {
    if (authMode === 'PROXY' && response && response.statusCode === 401) {
      return 500;
    }
    return response && response.statusCode;
  };
  if (error) {
    log.debug('[ERROR]: (id: ' + resource.id + ', url: ' + resource.url + ')');
    log.trace(
      '[ERROR]: (id: ' +
        resource.id +
        ', url: ' +
        resource.url +
        ') body : (' +
        error.toString() +
        ')'
    );

    let newResource = Object.assign({}, resource, {
      url: deconstructUrl(this.cdapConfig, resource.url, resource.requestOrigin),
    });
    this.connection.write(
      JSON.stringify(
        {
          resource: this.stripAuthHeaderInProxyMode(this.cdapConfig, newResource),
          error: error,
          warning: error.toString(),
          statusCode: getResponseCode(response),
          response: response && response.body,
        },
        stripResource
      )
    );
  } else {
    log.debug('[SUCCESS]: (id: ' + resource.id + ', url: ' + resource.url + ')');
    log.trace(
      '[' +
        timeDiff +
        'ms] Success (' +
        resource.id +
        ',' +
        resource.url +
        ') body : (' +
        JSON.stringify(body) +
        ')'
    );
    let newResource = Object.assign({}, resource, {
      url: deconstructUrl(this.cdapConfig, resource.url, resource.requestOrigin),
    });
    log.debug('[RESPONSE]: (id: ' + newResource.id + ', url: ' + newResource.url + ')');
    this.connection.write(
      JSON.stringify(
        {
          resource: this.stripAuthHeaderInProxyMode(this.cdapConfig, newResource),
          statusCode: getResponseCode(response),
          response: body,
        },
        stripResource
      )
    );
  }
}

/**
 * @private onSocketData
 * @param  {string} message received via socket
 */
function onSocketData(message) {
  try {
    message = JSON.parse(message);
    if (!isPlainObject(message)) {
      return;
    }
    var r = message.resource;
    if (!isPlainObject(r)) {
      return;
    }
    switch (message.action) {
      case 'template-config':
        log.debug(
          'ETL application config request (' +
            r.method +
            ',' +
            r.id +
            ',' +
            r.templateid +
            ',' +
            r.pluginid
        );
        this.pushConfiguration(r);
        break;
      case 'request': {
        const built = buildOutboundRequestOptions(this.cdapConfig, this.connection, r);
        if (built.error) {
          const errorResource = {
            id: r.id,
            method: r.method,
            url: typeof r.url === 'string' ? r.url : '',
            requestOrigin: r.requestOrigin,
            suppressErrors: Boolean(r.suppressErrors),
          };
          log.debug(
            '[REQUEST]: (method: ' +
              errorResource.method +
              ', id: ' +
              errorResource.id +
              ', url: ' +
              errorResource.url +
              ')'
          );
          emitResponse.call(this, errorResource, built.error, {
            statusCode: built.statusCode,
            body: built.error.message,
          });
          log.error('[ERROR]: (url: ' + errorResource.url + ') ' + built.error.message);
          return;
        }
        const { requestOptions, responseResource } = built;
        log.debug(
          '[REQUEST]: (method: ' +
            requestOptions.method +
            ', id: ' +
            responseResource.id +
            ', url: ' +
            requestOptions.url +
            ')'
        );
        const reqStream = this.requestClient(
          requestOptions,
          emitResponse.bind(this, responseResource)
        );
        if (reqStream && typeof reqStream.on === 'function') {
          reqStream.on('error', function(err) {
            log.error('[ERROR]: (url: ' + requestOptions.url + ') ' + err.message);
          });
        }
        break;
      }
    }
  } catch (e) {
    log.warn(e);
  }
}

/**
 * @private onSocketClose
 */
function onSocketClose() {
  log.debug('[SOCKET CLOSE] Connection to client "' + this.connection.id + '" closed');
}

export default Aggregator;
