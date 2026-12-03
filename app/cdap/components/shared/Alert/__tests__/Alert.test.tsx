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
import { cleanup, render, screen } from 'test-utils';
import Alert from 'components/shared/Alert';

const DOC_URL = 'https://example.com/docs/access-control';

describe('Alert', () => {
  afterEach(cleanup);

  it('truncates a message without a link', () => {
    render(<Alert showAlert={true} type="error" message="Insufficient privileges" />);

    const message = screen.getByText('Insufficient privileges');
    expect(message).toHaveClass('message', 'truncate');
    expect(message).not.toHaveClass('with-link');
    expect(message.querySelector('a')).toBeNull();
  });

  it('renders a link in the message as a link and lets that message wrap', () => {
    const text = `Insufficient privileges. For additional details, please refer to ${DOC_URL}`;
    render(<Alert showAlert={true} type="error" message={text} />);

    const link = screen.getByText(DOC_URL);
    expect(link).toHaveAttribute('href', DOC_URL);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');

    const message = link.closest('.message');
    expect(message).toHaveClass('with-link');
    expect(message).not.toHaveClass('truncate');
    expect(message).toHaveAttribute('title', text);
    expect(message.textContent).toBe(text);
  });
});
