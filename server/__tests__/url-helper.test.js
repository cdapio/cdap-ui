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

import {
  REQUEST_ORIGIN_ROUTER,
  REQUEST_ORIGIN_MARKET,
  normalizeMarketUrl,
  normalizeRouterUrl,
  isVerifiedMarketHost,
  validateHttpMethod,
  isAllowedRedirectTarget,
  createSafeRedirectValidator,
  deconstructUrl,
} from 'server/url-helper';

describe('server/url-helper', () => {
  const baseConfig = {
    'router.server.address': 'cdap-router.internal',
    'router.server.port': '11015',
    'router.ssl.server.port': '10443',
    'ssl.external.enabled': 'false',
    'market.base.url': 'https://hub.cdap.io/dev/v2',
    'market.base.urls': 'https://hub.cdap.io/dev/v2+https://storage.googleapis.com/cdap-market-v2/',
  };

  describe('normalizeMarketUrl & isVerifiedMarketHost', () => {
    it('allows valid URLs under configured market base URLs', () => {
      expect(normalizeMarketUrl(baseConfig, 'https://hub.cdap.io/dev/v2/packages.json')).toBe(
        'https://hub.cdap.io/dev/v2/packages.json'
      );
      expect(isVerifiedMarketHost(baseConfig, 'https://hub.cdap.io/dev/v2/packages.json')).toBe(
        true
      );
      expect(normalizeMarketUrl(baseConfig, 'https://hub.cdap.io/dev/v2')).toBe(
        'https://hub.cdap.io/dev/v2'
      );
      expect(
        normalizeMarketUrl(
          baseConfig,
          'https://storage.googleapis.com/cdap-market-v2/packages/my%20pkg/1.0/spec.json?alt=media'
        )
      ).toBe(
        'https://storage.googleapis.com/cdap-market-v2/packages/my%20pkg/1.0/spec.json?alt=media'
      );
    });

    it('supports root-path market URLs', () => {
      const rootMarketConfig = {
        'market.base.url': 'https://market.example.com',
      };
      expect(
        normalizeMarketUrl(rootMarketConfig, 'https://market.example.com/v2/packages.json')
      ).toBe('https://market.example.com/v2/packages.json');
    });

    it('rejects userinfo, host suffix, port, protocol, and path-prefix SSRF bypasses', () => {
      const maliciousUrls = [
        'https://hub.cdap.io@169.254.169.254/computeMetadata/v1/instance/service-accounts/default/email',
        'https://hub.cdap.io:pass@169.254.169.254/dev/v2/packages.json',
        'https://hub.cdap.io.evil.com/dev/v2/packages.json',
        'https://hub.cdap.io:8443/dev/v2/packages.json',
        'http://hub.cdap.io/dev/v2/packages.json',
        'https://hub.cdap.io/dev/v2-evil/packages.json',
        'https://storage.googleapis.com/cdap-market-v2-attacker/secret.json',
        'https://storage.googleapis.com/cdap-market-v2/../../other-bucket/secret.json',
        'https://storage.googleapis.com/cdap-market-v2/%2e%2e/%2e%2e/other-bucket/secret.json',
        'https://storage.googleapis.com/cdap-market-v2/..%2fother-bucket/secret.json',
        'https://storage.googleapis.com/cdap-market-v2/foo%2Fbar/spec.json',
        'https://hub.cdap.io\\@169.254.169.254/dev/v2/packages.json',
        'https://hub.cdap.io/dev/v2/packages.json\r\nX-Injected: true',
        'http://169.254.169.254/computeMetadata/v1/',
        'file:///etc/passwd',
        '',
        null,
        undefined,
        123,
        NaN,
        Infinity,
        -Infinity,
        ['https://hub.cdap.io/dev/v2/packages.json'],
      ];

      maliciousUrls.forEach((url) => {
        expect(normalizeMarketUrl(baseConfig, url)).toBeNull();
        expect(isVerifiedMarketHost(baseConfig, url)).toBe(false);
      });
    });
  });

  describe('normalizeRouterUrl', () => {
    it('constructs canonical router URLs for valid relative paths', () => {
      expect(normalizeRouterUrl(baseConfig, '/v3/version')).toBe(
        'http://cdap-router.internal:11015/v3/version'
      );
      expect(normalizeRouterUrl(baseConfig, '//v3/version')).toBe(
        'http://cdap-router.internal:11015//v3/version'
      );
      expect(normalizeRouterUrl(baseConfig, 'v3/namespaces/default/apps?scope=SYSTEM')).toBe(
        'http://cdap-router.internal:11015/v3/namespaces/default/apps?scope=SYSTEM'
      );
      expect(
        normalizeRouterUrl(baseConfig, '/v3/namespaces/default/profiles/system:dataproc')
      ).toBe('http://cdap-router.internal:11015/v3/namespaces/default/profiles/system:dataproc');
      expect(
        normalizeRouterUrl(baseConfig, '/v3/namespaces/default/connections/conn%2Fname')
      ).toBe('http://cdap-router.internal:11015/v3/namespaces/default/connections/conn%2Fname');
      expect(
        normalizeRouterUrl(baseConfig, '/v3/namespaces/default/connections/a..b%2Fc.d?limit=10')
      ).toBe(
        'http://cdap-router.internal:11015/v3/namespaces/default/connections/a..b%2Fc.d?limit=10'
      );
      expect(
        normalizeRouterUrl(baseConfig, '/v3/namespaces/default/apps/myApp/states/a%2Fb%2Bc%3D')
      ).toBe(
        'http://cdap-router.internal:11015/v3/namespaces/default/apps/myApp/states/a%2Fb%2Bc%3D'
      );
    });

    it('uses HTTPS and ssl port when ssl.external.enabled is true', () => {
      const sslConfig = Object.assign({}, baseConfig, {
        'ssl.external.enabled': 'true',
      });
      expect(normalizeRouterUrl(sslConfig, '/v3/version')).toBe(
        'https://cdap-router.internal:10443/v3/version'
      );
    });

    it('rejects explicit schemes, traversal segments, control characters, backslashes, and non-strings', () => {
      const invalidPaths = [
        'http://169.254.169.254/computeMetadata/v1/',
        'https://evil.example.com/v3/version',
        'file:///etc/passwd',
        '/v3/namespaces/default/../../system/apps',
        '/v3/namespaces/default/%2e%2e/system/apps',
        '/v3/namespaces/default/..%2fsystem/apps',
        '/v3/namespaces/default/foo%2F..%2Fvictim',
        '/v3/namespaces/default/foo%2F%2e%2e%2Fvictim',
        '/v3/namespaces/default/foo%2F.',
        '/v3/namespaces/default/.%2Ffoo',
        '/%2Fv3/version',
        '%2Fv3/version',
        '/v3/namespaces/default/connections/%2Fconn',
        '/v3/namespaces/default/connections/conn%2F',
        '/v3/namespaces/default/connections/conn%2F%2Fname',
        'http%3A%2F%2F169.254.169.254/computeMetadata/v1/',
        '/v3/namespaces/default/connections/conn%2F%5Cname',
        '/v3/namespaces/default/connections/conn%2F%00name',
        '/v3/version\\evil',
        '/v3/version\r\nX-Test: 1',
        '',
        null,
        undefined,
        NaN,
        Infinity,
        -Infinity,
        { url: '/v3/version' },
      ];

      invalidPaths.forEach((p) => {
        expect(normalizeRouterUrl(baseConfig, p)).toBeNull();
      });
    });
  });

  describe('validateHttpMethod', () => {
    it('allows standard methods for router and restricts market to GET/HEAD', () => {
      expect(validateHttpMethod('get', REQUEST_ORIGIN_ROUTER)).toBe('GET');
      expect(validateHttpMethod('POST', REQUEST_ORIGIN_ROUTER)).toBe('POST');
      expect(validateHttpMethod('PUT', REQUEST_ORIGIN_ROUTER)).toBe('PUT');
      expect(validateHttpMethod('DELETE', REQUEST_ORIGIN_ROUTER)).toBe('DELETE');
      expect(validateHttpMethod('GET', REQUEST_ORIGIN_MARKET)).toBe('GET');
      expect(validateHttpMethod('head', REQUEST_ORIGIN_MARKET)).toBe('HEAD');

      expect(validateHttpMethod('POST', REQUEST_ORIGIN_MARKET)).toBeNull();
      expect(validateHttpMethod('PUT', REQUEST_ORIGIN_MARKET)).toBeNull();
      expect(validateHttpMethod('TRACE', REQUEST_ORIGIN_ROUTER)).toBeNull();
      expect(validateHttpMethod('CONNECT', REQUEST_ORIGIN_ROUTER)).toBeNull();
      expect(validateHttpMethod('', REQUEST_ORIGIN_ROUTER)).toBeNull();
      expect(validateHttpMethod(null, REQUEST_ORIGIN_ROUTER)).toBeNull();
    });
  });

  describe('isAllowedRedirectTarget & createSafeRedirectValidator', () => {
    it('allows same-origin redirects for router and blocks cross-origin redirects', () => {
      const current = 'http://cdap-router.internal:11015/v3/namespaces';
      expect(
        isAllowedRedirectTarget(baseConfig, REQUEST_ORIGIN_ROUTER, current, '/v3/version')
      ).toBe(true);
      expect(
        isAllowedRedirectTarget(
          baseConfig,
          REQUEST_ORIGIN_ROUTER,
          current,
          'http://cdap-router.internal:11015/v3/version'
        )
      ).toBe(true);

      expect(
        isAllowedRedirectTarget(
          baseConfig,
          REQUEST_ORIGIN_ROUTER,
          current,
          'http://169.254.169.254/computeMetadata/v1/instance/service-accounts/default/token'
        )
      ).toBe(false);
      expect(
        isAllowedRedirectTarget(
          baseConfig,
          REQUEST_ORIGIN_ROUTER,
          current,
          '//169.254.169.254/computeMetadata/v1/'
        )
      ).toBe(false);
      expect(
        isAllowedRedirectTarget(
          baseConfig,
          REQUEST_ORIGIN_ROUTER,
          current,
          'http://user@cdap-router.internal:11015/v3/version'
        )
      ).toBe(false);
    });

    it('restricts market redirects to verified market hosts only', () => {
      const current = 'https://hub.cdap.io/dev/v2/packages.json';
      const validator = createSafeRedirectValidator(baseConfig, REQUEST_ORIGIN_MARKET, current);

      expect(
        validator({
          headers: { location: 'https://storage.googleapis.com/cdap-market-v2/packages.json' },
        })
      ).toBe(true);
      expect(
        validator({
          headers: { location: 'http://169.254.169.254/computeMetadata/v1/' },
        })
      ).toBe(false);
      expect(
        validator({
          headers: { location: 'https://storage.googleapis.com/other-bucket/secret' },
        })
      ).toBe(false);
      expect(validator({ headers: {} })).toBe(false);
    });
  });

  describe('deconstructUrl', () => {
    it('handles non-string inputs and default-port canonical URLs safely', () => {
      expect(deconstructUrl(baseConfig, undefined, REQUEST_ORIGIN_ROUTER)).toBeUndefined();
      expect(
        deconstructUrl(
          baseConfig,
          'http://cdap-router.internal:11015/v3/version',
          REQUEST_ORIGIN_ROUTER
        )
      ).toBe('/v3/version');

      const defaultHttpsPortConfig = Object.assign({}, baseConfig, {
        'ssl.external.enabled': 'true',
        'router.ssl.server.port': '443',
      });
      expect(
        deconstructUrl(
          defaultHttpsPortConfig,
          'https://cdap-router.internal/v3/version',
          REQUEST_ORIGIN_ROUTER
        )
      ).toBe('/v3/version');
    });
  });
});
