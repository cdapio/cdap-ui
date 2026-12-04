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

import T from 'i18n-react';
import { isCloudDataFusion } from 'services/ThemeHelper';
import { getCdapConfig } from 'services/helpers';

const PREFIX = 'features.AuthorizationMessage';
// Suffix the authorization extension appends to permission errors, e.g.
// "...on resource 'x'.For additional details, please refer to <url>" (<url> may be "null").
// This must match the backend wording exactly; if the wording changes, messages are shown
// unchanged (the Cloud Data Fusion specific text is not applied), so keep this in sync.
const AUTHZ_DOCS_SUFFIX = /\.?\s*For additional details, please refer to\s*\S*\s*$/;

/**
 * In Cloud Data Fusion, splits a permission error from the authorization extension into the
 * parts of the Cloud Data Fusion specific message. Returns null for any other message, or
 * when not running in Cloud Data Fusion, so callers can fall back to the original message.
 */
export function getCloudDataFusionAuthzMessage(message) {
  if (typeof message !== 'string' || !isCloudDataFusion() || !AUTHZ_DOCS_SUFFIX.test(message)) {
    return null;
  }
  return {
    message: `${message.replace(AUTHZ_DOCS_SUFFIX, '')}.`,
    requestAccess: T.translate(`${PREFIX}.cdfRequestAccess`),
    docsUrl: getCdapConfig('authorizationDocumentationUrl', null),
    docsPrefix: T.translate(`${PREFIX}.cdfCallToAction2.prefix`),
    docsLinkLabel: T.translate(`${PREFIX}.cdfCallToAction2.linkLabel`),
    docsSuffix: T.translate(`${PREFIX}.cdfCallToAction2.suffix`),
  };
}
