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
import { Theme } from 'services/ThemeHelper';
import T from 'i18n-react';
import If from 'components/shared/If';
import { CDF_RBAC_ROLES_DOC_URL } from 'services/linkify';

const cookie = new Cookies();
const PREFIX = 'features.AuthorizationMessage';

export default function AuthorizationErrorMessage({ message }) {
  // Cloud Data Fusion signs users in with their Google account and grants access through IAM
  // roles, so logging in as another user or creating a namespace from here can't help.
  const isCloudDataFusion =
    typeof Theme.productName === 'string' && Theme.productName.includes('Data Fusion');
  const messageFromBackend = typeof message === 'string' ? message.trim() : '';
  const heading =
    messageFromBackend ||
    T.translate(isCloudDataFusion ? `${PREFIX}.rbacMainMessage` : `${PREFIX}.mainMessage`);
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
    <div className="auth-error-message">
      <div className="auth-error-content">
        <h3>
          <span className="fa fa-exclamation-triangle" />
          <span>{heading}</span>
        </h3>
        <div className={isCloudDataFusion ? 'cta-section fit-heading' : 'cta-section'}>
          {isCloudDataFusion ? (
            <ul>
              <li>
                <span>{T.translate(`${PREFIX}.rbacCallToAction1`)}</span>
              </li>
              <li>
                <span>{T.translate(`${PREFIX}.rbacDocsMessage.prefix`)}</span>
                <a
                  className="link"
                  href={CDF_RBAC_ROLES_DOC_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {T.translate(`${PREFIX}.rbacDocsMessage.rolesAndPermissionsLabel`)}
                </a>
                <span>{T.translate(`${PREFIX}.rbacDocsMessage.suffix`)}</span>
              </li>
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
    </div>
  );
}

AuthorizationErrorMessage.propTypes = {
  message: PropTypes.string,
};
