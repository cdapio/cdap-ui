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

import { linkifyToHtml } from 'services/linkify';

const DOC_URL = 'https://example.com/docs/access-control';
const LINK = `<a href="${DOC_URL}" target="_blank" rel="noopener noreferrer">${DOC_URL}</a>`;

/**
 * Loads the AngularJS service, which registers itself on the angular global, and returns the
 * service together with the fakes it was created with.
 */
function createAlertService() {
  let factory;
  global.PKG = { name: 'cdap-ui' };
  global.angular = {
    module: () => ({
      factory: (name, serviceFactory) => {
        factory = serviceFactory;
      },
    }),
    extend: Object.assign,
    isArray: Array.isArray,
    isString: (value) => typeof value === 'string',
    toJson: JSON.stringify,
  };
  window.CaskCommon = {
    ALERT_STATUS: { Success: 'success', Info: 'info' },
    linkifyToHtml,
  };
  jest.isolateModules(() => {
    require('../../../services/alert-on-valium/alert-on-valium.js');
  });

  const shownAlert = { hide: jest.fn(), $scope: {} };
  const $alert = jest.fn(() => shownAlert);
  const $window = { scrollTo: jest.fn() };
  // Marks the HTML that the service trusts, so a test can tell it from plain text.
  const $sce = { trustAsHtml: (html) => ({ trustedHtml: html }) };
  return { service: factory($alert, $window, $sce), $alert, shownAlert };
}

describe('myAlertOnValium', () => {
  afterEach(() => {
    delete global.PKG;
    delete global.angular;
    delete window.CaskCommon;
  });

  it('escapes markup in the content, which the alert renders as HTML', () => {
    const { service, $alert } = createAlertService();

    service.show({ type: 'danger', content: '<img src=x onerror=alert(1)> failed' });

    expect($alert).toHaveBeenCalledTimes(1);
    expect($alert.mock.calls[0][0].content).toBe('&lt;img src=x onerror=alert(1)&gt; failed');
  });

  it('makes a link in the content clickable and marks the content to wrap', () => {
    const { service, $alert } = createAlertService();

    service.show({ type: 'danger', content: `Insufficient privileges. Refer to ${DOC_URL}` });

    expect($alert.mock.calls[0][0].content).toBe(
      `<span class="alert-text-with-link">Insufficient privileges. Refer to ${LINK}</span>`
    );
  });

  it('passes the other options on and leaves the content of the caller unchanged', () => {
    const { service, $alert } = createAlertService();
    const options = { type: 'danger', content: `Refer to ${DOC_URL}`, container: '#alerts' };

    service.show(options);

    expect($alert.mock.calls[0][0]).toMatchObject({
      type: 'danger',
      container: '#alerts',
      duration: false,
    });
    expect(options.content).toBe(`Refer to ${DOC_URL}`);
  });

  it('closes a success alert after a few seconds', () => {
    const { service, $alert } = createAlertService();

    service.show({ type: 'success', content: 'Saved' });

    expect($alert.mock.calls[0][0]).toMatchObject({ content: 'Saved', duration: 3 });
  });

  it('leaves content that is not a string as it is', () => {
    const { service, $alert } = createAlertService();

    service.show({ type: 'danger' });
    expect($alert.mock.calls[0][0].content).toBeUndefined();

    const errorObject = { message: 'failed' };
    service.show({ type: 'danger', content: errorObject });
    expect($alert.mock.calls[1][0].content).toBe(errorObject);
  });

  it('turns each message of an error template into trusted HTML with clickable links', () => {
    const { service, shownAlert } = createAlertService();
    const templateScope = {
      content: [`Deploy failed: <b>denied</b>. Refer to ${DOC_URL}`, 'Missing sink', { code: 7 }],
      currentIndex: 0,
      moveToNextIndex() {
        this.currentIndex += 1;
      },
    };

    service.show({ type: 'danger', templateUrl: '/error-template.html', templateScope });

    const shownScope = shownAlert.$scope.templateScope;
    expect(shownScope.content).toEqual([
      {
        trustedHtml: `<span class="alert-text-with-link">Deploy failed: &lt;b&gt;denied&lt;/b&gt;. Refer to ${LINK}</span>`,
      },
      { trustedHtml: 'Missing sink' },
      { trustedHtml: '{&quot;code&quot;:7}' },
    ]);
    expect(templateScope.content[1]).toBe('Missing sink');

    // The template calls the navigation functions on the scope that is shown.
    shownScope.moveToNextIndex();
    expect(shownScope.currentIndex).toBe(1);
  });

  it('shows a message of an error template that is not a string as JSON, or as nothing', () => {
    const { service, shownAlert } = createAlertService();
    const templateScope = { content: [null, undefined, () => 'not JSON', 7], currentIndex: 0 };

    service.show({ type: 'danger', templateUrl: '/error-template.html', templateScope });

    expect(shownAlert.$scope.templateScope.content).toEqual([
      { trustedHtml: '' },
      { trustedHtml: '' },
      { trustedHtml: '' },
      { trustedHtml: '7' },
    ]);
  });

  it('passes on the scope of a template whose content is not a list of messages', () => {
    const { service, shownAlert } = createAlertService();
    const templateScope = { content: 'one message' };

    service.show({ type: 'danger', templateUrl: '/custom.html', templateScope });
    expect(shownAlert.$scope.templateScope).toBe(templateScope);

    service.show({ type: 'danger', templateUrl: '/custom.html' });
    expect(shownAlert.$scope.templateScope).toBeUndefined();
  });

  it('hides the previous alert before it shows the next one', () => {
    const { service, shownAlert } = createAlertService();

    service.show({ type: 'danger', content: 'first' });
    expect(shownAlert.hide).not.toHaveBeenCalled();

    service.show({ type: 'danger', content: 'second' });
    expect(shownAlert.hide).toHaveBeenCalledTimes(1);
  });
});
