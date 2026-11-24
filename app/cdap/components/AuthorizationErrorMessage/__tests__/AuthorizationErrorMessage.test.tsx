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

import React from 'react';
import T from 'i18n-react';
import { cleanup, render } from 'test-utils';
import AuthorizationErrorMessage from 'components/AuthorizationErrorMessage';
import NamespaceStore from 'services/NamespaceStore';
import NamespaceActions from 'services/NamespaceStore/NamespaceActions';
import { Theme } from 'services/ThemeHelper';

const enText = require('text/text-en.yaml');
T.setTexts(enText);

const ROLES_DOC_URL =
  'https://cloud.google.com/data-fusion/docs/concepts/rbac-roles-and-permissions';
const ROLE_GUIDANCE =
  'Contact your administrator to grant you a Cloud Data Fusion role (Viewer, Developer, Operator, Editor, or Admin) on this instance or on a namespace.';

describe('AuthorizationErrorMessage', () => {
  const originalProductName = Theme.productName;
  const originalUsername = NamespaceStore.getState().username;

  afterEach(() => {
    cleanup();
    Theme.productName = originalProductName;
    NamespaceStore.dispatch({
      type: NamespaceActions.updateUsername,
      payload: { username: originalUsername },
    });
  });

  describe('on Cloud Data Fusion', () => {
    beforeEach(() => {
      Theme.productName = 'Cloud Data Fusion';
    });

    it('explains the missing access, names the roles and links to the roles documentation', () => {
      const { getByText } = render(<AuthorizationErrorMessage />);

      expect(
        getByText(/You don't have permission to access this Cloud Data Fusion instance/)
      ).toBeInTheDocument();
      expect(getByText(ROLE_GUIDANCE)).toBeInTheDocument();

      const rolesDocLink = getByText('RBAC roles and permissions').closest('a');
      expect(rolesDocLink).toHaveAttribute('href', ROLES_DOC_URL);
      expect(rolesDocLink).toHaveAttribute('target', '_blank');
      expect(rolesDocLink).toHaveAttribute('rel', 'noopener noreferrer');
    });

    it('links to one document only', () => {
      const { container } = render(<AuthorizationErrorMessage />);

      expect(container.querySelectorAll('a')).toHaveLength(1);
    });

    it('offers neither logging in as another user nor creating a namespace', () => {
      NamespaceStore.dispatch({
        type: NamespaceActions.updateUsername,
        payload: { username: 'alice' },
      });
      const { queryByText } = render(<AuthorizationErrorMessage />);

      expect(queryByText(/as another user/)).toBeNull();
      expect(queryByText(/You are logged in as/)).toBeNull();
      expect(queryByText(/Create a new namespace/)).toBeNull();
      expect(queryByText(/You are not authorized to access any existing namespace/)).toBeNull();
    });

    it('shows the message from the backend in place of the default heading', () => {
      const { getByText, queryByText } = render(
        <AuthorizationErrorMessage message="You are not authorized to access 'prod-ns' namespace" />
      );

      expect(getByText("You are not authorized to access 'prod-ns' namespace")).toBeInTheDocument();
      expect(queryByText(/You don't have permission to access this/)).toBeNull();
      expect(getByText(ROLE_GUIDANCE)).toBeInTheDocument();
    });

    it.each([[undefined], [null], [''], ['   ']])(
      'falls back to the default heading when the message is %p',
      (message) => {
        const { getByText } = render(<AuthorizationErrorMessage message={message} />);

        expect(
          getByText(/You don't have permission to access this Cloud Data Fusion instance/)
        ).toBeInTheDocument();
      }
    );

    it('is recognised by any product name that contains Data Fusion', () => {
      Theme.productName = 'Data Fusion';
      const { getByText } = render(<AuthorizationErrorMessage />);

      expect(getByText(ROLE_GUIDANCE)).toBeInTheDocument();
    });
  });

  describe('on CDAP', () => {
    beforeEach(() => {
      Theme.productName = 'CDAP';
    });

    it('shows the CDAP heading and all three suggestions', () => {
      const { container, getByText, queryByText } = render(<AuthorizationErrorMessage />);

      expect(
        getByText(/You are not authorized to access any existing namespace/)
      ).toBeInTheDocument();
      expect(
        getByText('Please contact your system administrator to request access to a namespace')
      ).toBeInTheDocument();
      expect(getByText(/as another user/)).toBeInTheDocument();
      expect(getByText(/Create a new namespace/)).toBeInTheDocument();
      expect(queryByText(/You are logged in as/)).toBeNull();

      expect(queryByText(ROLE_GUIDANCE)).toBeNull();
      expect(queryByText('RBAC roles and permissions')).toBeNull();
      expect(container.querySelectorAll('a')).toHaveLength(0);
    });

    it('names the user who is logged in', () => {
      NamespaceStore.dispatch({
        type: NamespaceActions.updateUsername,
        payload: { username: 'alice' },
      });
      const { getByText } = render(<AuthorizationErrorMessage />);

      expect(getByText(/You are logged in as/)).toBeInTheDocument();
      expect(getByText('alice')).toBeInTheDocument();
    });

    it('shows the message from the backend in place of the default heading', () => {
      const { getByText, queryByText } = render(
        <AuthorizationErrorMessage message="You are not authorized to access 'prod-ns' namespace" />
      );

      expect(getByText("You are not authorized to access 'prod-ns' namespace")).toBeInTheDocument();
      expect(queryByText(/You are not authorized to access any existing namespace/)).toBeNull();
    });

    it('shows the suggestions when the product name is missing', () => {
      Theme.productName = undefined;
      const { getByText } = render(<AuthorizationErrorMessage />);

      expect(getByText(/Create a new namespace/)).toBeInTheDocument();
    });
  });
});
