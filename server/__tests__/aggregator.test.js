/**
 * @jest-environment node
 */
/*
 * Copyright © 2026 Cask Data, Inc.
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

import EventEmitter from 'events';
import http from 'http';
import request from 'request';
import Aggregator, { buildOutboundRequestOptions } from 'server/aggregator';
import { stripAuthHeadersInProxyMode } from 'server/express';
import { REQUEST_ORIGIN_ROUTER, REQUEST_ORIGIN_MARKET } from 'server/url-helper';
import * as sessionToken from 'server/token';

function createMockConnection(overrides = {}) {
  const conn = new EventEmitter();
  conn.id = 'test-conn-1';
  conn.authToken = 'Bearer server-auth-token';
  conn.userid = 'legit-user@example.com';
  conn.written = [];
  conn.ended = false;
  conn.write = (data) => {
    conn.written.push(JSON.parse(data));
  };
  conn.end = () => {
    conn.ended = true;
  };
  return Object.assign(conn, overrides);
}

function startHttpServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({
        server,
        port: address.port,
        close: () => new Promise((res) => server.close(res)),
      });
    });
  });
}

describe('server/aggregator security hardening', () => {
  const baseConfig = {
    'instance.metadata.id': 'test-instance',
    'session.secret.key': 'test-session-secret-key-for-unit-tests',
    'router.server.address': '127.0.0.1',
    'router.server.port': '11015',
    'ssl.external.enabled': 'false',
    'security.authentication.mode': 'PROXY',
    'security.authentication.proxy.user.identity.header': 'x-inverting-proxy-user-id',
    'market.base.url': 'https://hub.cdap.io/dev/v2',
  };

  describe('buildOutboundRequestOptions', () => {
    const conn = {
      authToken: 'Bearer server-token',
      userid: 'alice@example.com',
    };

    it('rejects SSRF payload with custom origin, uri override, and metadata header', () => {
      const pocResource = {
        id: 'ssrf-email-1',
        method: 'GET',
        requestOrigin: 'BYPASS',
        url: '//v3/version',
        uri: 'http://169.254.169.254/computeMetadata/v1/instance/service-accounts/default/email',
        headers: { 'Metadata-Flavor': 'Google' },
      };

      const result = buildOutboundRequestOptions(baseConfig, conn, pocResource);
      expect(result.error).toBeInstanceOf(Error);
      expect(result.statusCode).toBe(403);
      expect(result.requestOptions).toBeUndefined();
    });

    it('rejects arbitrary requestOrigin values even without uri', () => {
      const resource = {
        id: 'origin-bypass',
        method: 'GET',
        requestOrigin: 'BYPASS',
        url: '/v3/version',
        headers: { 'x-inverting-proxy-user-id': 'spoofed-admin@example.com' },
      };

      const result = buildOutboundRequestOptions(baseConfig, conn, resource);
      expect(result.error).toBeInstanceOf(Error);
      expect(result.error.message).toBe('invalid request origin');
      expect(result.statusCode).toBe(403);
    });

    it('rejects dangerous request library override properties', () => {
      const forbiddenPayloads = [
        { uri: 'http://169.254.169.254/computeMetadata/v1/' },
        { baseUrl: 'http://169.254.169.254' },
        { proxy: 'http://attacker.example.com:8080' },
        { har: { url: 'http://169.254.169.254/computeMetadata/v1/', method: 'GET' } },
        { socketPath: '/var/run/docker.sock' },
        { host: '169.254.169.254' },
        { hostname: '169.254.169.254' },
        { port: 80 },
        { protocol: 'http:' },
        { agentOptions: { host: '169.254.169.254' } },
        { followRedirect: true },
        { followAllRedirects: true },
        { auth: { user: 'a', pass: 'b' } },
      ];

      forbiddenPayloads.forEach((extra) => {
        const resource = Object.assign(
          {
            id: 'opt-inject',
            method: 'GET',
            requestOrigin: REQUEST_ORIGIN_ROUTER,
            url: '/v3/version',
          },
          extra
        );
        const result = buildOutboundRequestOptions(baseConfig, conn, resource);
        expect(result.error).toBeInstanceOf(Error);
        expect(result.statusCode).toBe(403);
      });
    });

    it('builds a fresh allowlisted options object for ROUTER and strips non-allowlisted headers', () => {
      const resource = {
        id: 'router-req-1',
        method: 'post',
        requestOrigin: REQUEST_ORIGIN_ROUTER,
        url: '/v3/metrics/query',
        json: true,
        body: { queries: [] },
        qs: { aggregate: 'true' },
        suppressErrors: true,
        intervalTime: 5000,
        unexpectedClientField: 'should-not-pass-through',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'Metadata-Flavor': 'Google',
          Host: '169.254.169.254',
          Cookie: 'session=attacker',
          AUTHORIZATION: 'Bearer spoofed-token',
          'X-Inverting-Proxy-User-Id': 'spoofed-admin@example.com',
        },
      };

      const { error, requestOptions, responseResource } = buildOutboundRequestOptions(
        baseConfig,
        conn,
        resource
      );
      expect(error).toBeUndefined();
      expect(requestOptions.url).toBe('http://127.0.0.1:11015/v3/metrics/query');
      expect(requestOptions.method).toBe('POST');
      expect(requestOptions.json).toBe(true);
      expect(requestOptions.body).toEqual({ queries: [] });
      expect(requestOptions.qs).toEqual({ aggregate: 'true' });
      expect(typeof requestOptions.followRedirect).toBe('function');

      // Ensure raw client object properties are not copied over
      expect(requestOptions.unexpectedClientField).toBeUndefined();
      expect(requestOptions.intervalTime).toBeUndefined();
      expect(requestOptions.uri).toBeUndefined();
      expect(requestOptions.proxy).toBeUndefined();

      // Ensure only allowlisted headers + trusted server auth headers are present
      expect(requestOptions.headers).toEqual({
        'content-type': 'application/json',
        accept: 'application/json',
        Authorization: 'Bearer server-token',
        'x-inverting-proxy-user-id': 'alice@example.com',
      });

      // Ensure server auth headers are not attached to responseResource
      expect(responseResource.headers).toBeUndefined();
      expect(responseResource.id).toBe('router-req-1');
      expect(responseResource.suppressErrors).toBe(true);
    });

    it('builds allowlisted MARKET options without injecting server auth headers', () => {
      const resource = {
        id: 'market-req-1',
        method: 'GET',
        requestOrigin: REQUEST_ORIGIN_MARKET,
        url: 'https://hub.cdap.io/dev/v2/packages.json',
        headers: {
          Accept: 'application/json',
          'Metadata-Flavor': 'Google',
          Authorization: 'Bearer should-be-stripped',
        },
      };

      const { error, requestOptions } = buildOutboundRequestOptions(baseConfig, conn, resource);
      expect(error).toBeUndefined();
      expect(requestOptions.url).toBe('https://hub.cdap.io/dev/v2/packages.json');
      expect(requestOptions.method).toBe('GET');
      expect(requestOptions.headers).toEqual({
        accept: 'application/json',
      });
    });

    it('rejects non-GET/HEAD methods for MARKET, invalid json/body types, and CRLF headers', () => {
      expect(
        buildOutboundRequestOptions(baseConfig, conn, {
          id: '1',
          method: 'POST',
          requestOrigin: REQUEST_ORIGIN_MARKET,
          url: 'https://hub.cdap.io/dev/v2/packages.json',
        }).statusCode
      ).toBe(400);

      expect(
        buildOutboundRequestOptions(baseConfig, conn, {
          id: '2',
          method: 'GET',
          url: '/v3/version',
          json: { injected: true },
        }).statusCode
      ).toBe(400);

      expect(
        buildOutboundRequestOptions(baseConfig, conn, {
          id: '3',
          method: 'POST',
          url: '/v3/version',
          json: false,
          body: { notAString: true },
        }).statusCode
      ).toBe(400);

      expect(
        buildOutboundRequestOptions(baseConfig, conn, {
          id: '4',
          method: 'GET',
          url: '/v3/version',
          headers: { 'Content-Type': 'application/json\r\nMetadata-Flavor: Google' },
        }).statusCode
      ).toBe(400);
    });
  });

  describe('Aggregator socket handling and real HTTP integration', () => {
    it('blocks custom origin + uri override SSRF over WebSocket without calling the HTTP client', () => {
      const conn = createMockConnection();
      const mockRequest = jest.fn();
      new Aggregator(conn, baseConfig, mockRequest);

      const validToken = sessionToken.generateToken(baseConfig, console);
      conn.emit(
        'data',
        JSON.stringify({
          action: 'request',
          sessionToken: validToken,
          resource: {
            id: 'ssrf-email-1',
            method: 'GET',
            requestOrigin: 'BYPASS',
            url: '//v3/version',
            uri:
              'http://169.254.169.254/computeMetadata/v1/instance/service-accounts/default/email',
            headers: { 'Metadata-Flavor': 'Google' },
          },
        })
      );

      expect(mockRequest).not.toHaveBeenCalled();
      expect(conn.written).toHaveLength(1);
      expect(conn.written[0].statusCode).toBe(403);
      expect(conn.written[0].resource.id).toBe('ssrf-email-1');
    });

    it('blocks path traversal in template-config requests', () => {
      const conn = createMockConnection();
      const mockRequest = jest.fn();
      new Aggregator(conn, baseConfig, mockRequest);

      const validToken = sessionToken.generateToken(baseConfig, console);
      conn.emit(
        'data',
        JSON.stringify({
          action: 'template-config',
          sessionToken: validToken,
          resource: {
            id: 'tpl-traversal-1',
            templateid: '../../server/config/development',
            pluginid: 'security',
          },
        })
      );

      expect(conn.written).toHaveLength(1);
      expect(conn.written[0].statusCode).toBe(400);
      expect(conn.written[0].response).toBe('INVALID_TEMPLATE_CONFIG_REQUEST');
    });

    it('executes valid router requests with real request client and blocks cross-origin redirects to metadata', async () => {
      let metadataHitCount = 0;
      const receivedRouterRequests = [];

      const metadataServer = await startHttpServer((req, res) => {
        metadataHitCount += 1;
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('datafusion-system@tenant-project.iam.gserviceaccount.com');
      });

      const routerServer = await startHttpServer((req, res) => {
        receivedRouterRequests.push({
          url: req.url,
          method: req.method,
          headers: req.headers,
        });
        if (req.url === '/v3/redirect-to-metadata') {
          res.writeHead(302, {
            Location: `http://127.0.0.1:${metadataServer.port}/computeMetadata/v1/instance/service-accounts/default/email`,
          });
          res.end();
          return;
        }
        if (req.url === '/v3/redirect-same-origin') {
          res.writeHead(302, { Location: '/v3/version' });
          res.end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ version: '6.12.0' }));
      });

      try {
        const liveConfig = Object.assign({}, baseConfig, {
          'router.server.address': '127.0.0.1',
          'router.server.port': String(routerServer.port),
        });
        const conn = createMockConnection();
        new Aggregator(conn, liveConfig, request);
        const validToken = sessionToken.generateToken(liveConfig, console);

        const waitForMessageCount = (expectedCount) =>
          new Promise((resolve, reject) => {
            const timeout = setTimeout(
              () => reject(new Error(`Timed out waiting for ${expectedCount} socket responses`)),
              5000
            );
            const interval = setInterval(() => {
              if (conn.written.length >= expectedCount) {
                clearTimeout(timeout);
                clearInterval(interval);
                resolve();
              }
            }, 10);
          });

        // 1. Valid router request succeeds and sends trusted auth headers (not spoofed ones)
        conn.emit(
          'data',
          JSON.stringify({
            action: 'request',
            sessionToken: validToken,
            resource: {
              id: 'valid-1',
              method: 'GET',
              requestOrigin: REQUEST_ORIGIN_ROUTER,
              url: '/v3/version',
              json: true,
              headers: {
                'Metadata-Flavor': 'Google',
                'X-Inverting-Proxy-User-Id': 'attacker@evil.com',
                Accept: 'application/json',
              },
            },
          })
        );
        await waitForMessageCount(1);

        expect(conn.written[0].statusCode).toBe(200);
        expect(conn.written[0].response).toEqual({ version: '6.12.0' });
        expect(receivedRouterRequests[0].headers['authorization']).toBe('Bearer server-auth-token');
        expect(receivedRouterRequests[0].headers['x-inverting-proxy-user-id']).toBe(
          'legit-user@example.com'
        );
        expect(receivedRouterRequests[0].headers['metadata-flavor']).toBeUndefined();

        // 2. Cross-origin 302 redirect to metadata server is NOT followed
        conn.emit(
          'data',
          JSON.stringify({
            action: 'request',
            sessionToken: validToken,
            resource: {
              id: 'redirect-ssrf-1',
              method: 'GET',
              requestOrigin: REQUEST_ORIGIN_ROUTER,
              url: '/v3/redirect-to-metadata',
            },
          })
        );
        await waitForMessageCount(2);

        expect(conn.written[1].statusCode).toBe(302);
        expect(metadataHitCount).toBe(0);

        // 3. Same-origin 302 redirect on router IS followed
        conn.emit(
          'data',
          JSON.stringify({
            action: 'request',
            sessionToken: validToken,
            resource: {
              id: 'redirect-same-origin-1',
              method: 'GET',
              requestOrigin: REQUEST_ORIGIN_ROUTER,
              url: '/v3/redirect-same-origin',
              json: true,
            },
          })
        );
        await waitForMessageCount(3);

        expect(conn.written[2].statusCode).toBe(200);
        expect(conn.written[2].response).toEqual({ version: '6.12.0' });
      } finally {
        await routerServer.close();
        await metadataServer.close();
      }
    });

    it('strips auth and proxy identity headers case-insensitively in PROXY mode', () => {
      const mixedCaseConfig = Object.assign({}, baseConfig, {
        'security.authentication.proxy.user.identity.header': 'X-Inverting-Proxy-User-Id',
      });
      const res = {
        headers: {
          Authorization: 'Bearer upper',
          authorization: 'Bearer lower',
          AUTHORIZATION: 'Bearer caps',
          'x-inverting-proxy-user-id': 'alice@example.com',
          'X-Inverting-Proxy-User-Id': 'alice@example.com',
          'content-type': 'application/json',
        },
      };
      const stripped = stripAuthHeadersInProxyMode(mixedCaseConfig, res);
      expect(stripped.headers).toEqual({ 'content-type': 'application/json' });
      expect(stripAuthHeadersInProxyMode(mixedCaseConfig, { headers: null })).toEqual({
        headers: null,
      });
    });
  });
});
