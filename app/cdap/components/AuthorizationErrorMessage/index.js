/*
 * Copyright © 2017 Cask Data, Inc.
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

import PropTypes from 'prop-types';
import React from 'react';
require('./AuthorizationMessage.scss');
import NamespaceStore from 'services/NamespaceStore';
import Cookies from 'universal-cookie';
import RedirectToLogin from 'services/redirect-to-login';
import ee from 'event-emitter';
import globalEvents from 'services/global-events';
import T from 'i18n-react';
import If from 'components/shared/If';
import { isCloudDataFusion as isCloudDataFusionTheme } from 'services/ThemeHelper';
import { getCdapConfig } from 'services/helpers';

const cookie = new Cookies();
const PREFIX = 'features.AuthorizationMessage';

export default function AuthorizationErrorMessage({ message }) {
  const isCloudDataFusion = isCloudDataFusionTheme();
  const docsUrl = getCdapConfig('authorizationDocumentationUrl', null);
  const heading =
    message || T.translate(`${PREFIX}.${isCloudDataFusion ? 'cdfMainMessage' : 'mainMessage'}`);
  let eventEmitter = ee(ee);
  const logout = () => {
    cookie.remove('show-splash-screen-for-session', { path: '/' });
    RedirectToLogin({ statusCode: 401 });
  };
  const openNamespaceCreateWizard = () => {
    eventEmitter.emit(globalEvents.CREATENAMESPACE);
  };
  let username = NamespaceStore.getState().username;
  return (
    <div className={isCloudDataFusion ? 'auth-error-message fit-heading' : 'auth-error-message'}>
      <h3>
        <span className="fa fa-exclamation-triangle" />
        <span>{heading}</span>
      </h3>
      <div className="cta-section">
        {isCloudDataFusion ? (
          <ul>
            <li>
              <span>{T.translate(`${PREFIX}.cdfCallToAction1`)}</span>
            </li>
            <If condition={docsUrl}>
              <li>
                <span>{T.translate(`${PREFIX}.cdfCallToAction2.prefix`)}</span>
                <a className="link" href={docsUrl} target="_blank" rel="noopener noreferrer">
                  {T.translate(`${PREFIX}.cdfCallToAction2.linkLabel`)}
                </a>
                <span>{T.translate(`${PREFIX}.cdfCallToAction2.suffix`)}</span>
              </li>
            </If>
          </ul>
        ) : (
          <ul>
            <li>
              <span>{T.translate(`${PREFIX}.callToAction1`)}</span>
            </li>
            <li>
              <If condition={username}>
                <span>{T.translate(`${PREFIX}.callToAction2.message1`, { username })}</span>
              </If>
              <span className="link" onClick={logout}>
                {T.translate(`${PREFIX}.callToAction2.loginLabel`)}
              </span>
              <span>{T.translate(`${PREFIX}.callToAction2.message2`)}</span>
            </li>
            <li>
              <span className="link" onClick={openNamespaceCreateWizard}>
                {T.translate(`${PREFIX}.callToAction3.message1`)}
              </span>
              <span>{T.translate(`${PREFIX}.callToAction3.message2`)}</span>
            </li>
          </ul>
        )}
      </div>
    </div>
  );
}

AuthorizationErrorMessage.propTypes = {
  message: PropTypes.string,
};
