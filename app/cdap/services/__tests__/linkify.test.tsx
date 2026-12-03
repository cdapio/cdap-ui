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
import { cleanup, render } from 'test-utils';
import T from 'i18n-react';
import { CDF_RBAC_ROLES_DOC_URL, linkifyToHtml, renderTextWithLinks } from 'services/linkify';

T.setTexts(require('text/text-en.yaml'));

const DOC_URL = 'https://example.com/docs/access-control';
const ROLES_DOC_LABEL = 'RBAC roles and permissions';

describe('renderTextWithLinks', () => {
  afterEach(cleanup);

  it('returns text without a link unchanged', () => {
    expect(renderTextWithLinks('Insufficient privileges')).toBe('Insufficient privileges');
    expect(renderTextWithLinks('')).toBe('');
  });

  it('renders an https link that opens in a new tab and keeps the surrounding text', () => {
    const { container, getByText } = render(
      <span>{renderTextWithLinks(`For details, refer to ${DOC_URL} and retry`)}</span>
    );

    const link = getByText(DOC_URL);
    expect(link.tagName).toBe('A');
    expect(link).toHaveAttribute('href', DOC_URL);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(container.textContent).toBe(`For details, refer to ${DOC_URL} and retry`);
  });

  it('leaves the punctuation that ends the sentence out of the link', () => {
    const { container, getByText } = render(
      <span>{renderTextWithLinks(`See ${DOC_URL}. Or (${DOC_URL}), then ${DOC_URL}`)}</span>
    );

    const links = container.querySelectorAll('a');
    expect(links).toHaveLength(3);
    links.forEach((link) => expect(link).toHaveAttribute('href', DOC_URL));
    expect(container.textContent).toBe(`See ${DOC_URL}. Or (${DOC_URL}), then ${DOC_URL}`);
    expect(getByText(/^See/)).toBeInTheDocument();
  });

  it('only makes https links clickable', () => {
    const text = 'http://example.com javascript:alert(1) ftp://example.com HTTPS://example.com';
    expect(renderTextWithLinks(text)).toBe(text);
  });

  it('shows the roles documentation by name, with its address as the hover text', () => {
    const { container, getByText } = render(
      <span>{renderTextWithLinks(`Please refer to ${CDF_RBAC_ROLES_DOC_URL}`)}</span>
    );

    const link = getByText(ROLES_DOC_LABEL);
    expect(link.tagName).toBe('A');
    expect(link).toHaveAttribute('href', CDF_RBAC_ROLES_DOC_URL);
    expect(link).toHaveAttribute('title', CDF_RBAC_ROLES_DOC_URL);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(container.textContent).toBe(`Please refer to ${ROLES_DOC_LABEL}`);
  });

  it('shows a link that only starts with the roles documentation address as its address', () => {
    const otherPage = `${CDF_RBAC_ROLES_DOC_URL}/other`;
    const { getByText } = render(<span>{renderTextWithLinks(`Refer to ${otherPage}`)}</span>);

    const link = getByText(otherPage);
    expect(link).toHaveAttribute('href', otherPage);
    expect(link).not.toHaveAttribute('title');
  });

  it('does not take the name of a link from an inherited property', () => {
    const { getByText } = render(
      <span>{renderTextWithLinks('Refer to https://constructor')}</span>
    );

    expect(getByText('https://constructor')).toHaveAttribute('href', 'https://constructor');
  });

  it('does not make a link of a scheme that no address follows', () => {
    const text = 'https:// https://. (https://) https://...';
    expect(renderTextWithLinks(text)).toBe(text);
  });

  it('renders markup in the text as text', () => {
    const { container } = render(
      <span>{renderTextWithLinks(`<img src=x onerror=alert(1)> ${DOC_URL}`)}</span>
    );

    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toBe(`<img src=x onerror=alert(1)> ${DOC_URL}`);
  });
});

describe('a Cloud Data Fusion permission error', () => {
  afterEach(cleanup);

  const REFERENCE = `For additional details, please refer to ${CDF_RBAC_ROLES_DOC_URL}`;
  const GUIDANCE = `Contact your administrator to request access. For details, see ${ROLES_DOC_LABEL}.`;

  it('tells the user to contact their administrator and names the roles documentation', () => {
    const error = `Insufficient privileges to perform action 'execute' on resource 'Workflow'.${REFERENCE}`;
    const { container, getByText } = render(<span>{renderTextWithLinks(error)}</span>);

    expect(container.textContent).toBe(
      `Insufficient privileges to perform action 'execute' on resource 'Workflow'. ${GUIDANCE}`
    );
    expect(getByText(ROLES_DOC_LABEL)).toHaveAttribute('href', CDF_RBAC_ROLES_DOC_URL);
  });

  it('gets the same guidance as HTML', () => {
    expect(linkifyToHtml(`Deploy failed: <denied>. ${REFERENCE}`)).toBe(
      `Deploy failed: &lt;denied&gt;. Contact your administrator to request access. For details, see <a href="${CDF_RBAC_ROLES_DOC_URL}" title="${CDF_RBAC_ROLES_DOC_URL}" target="_blank" rel="noopener noreferrer">${ROLES_DOC_LABEL}</a>.`
    );
  });

  it('keeps one full stop when the error already ends with one, and the text after it', () => {
    const { container } = render(
      <span>{renderTextWithLinks(`Denied.${REFERENCE}. Try again later`)}</span>
    );

    expect(container.textContent).toBe(`Denied. ${GUIDANCE} Try again later`);
  });

  it('adds no leading space when the error is the reference alone', () => {
    const { container } = render(<span>{renderTextWithLinks(REFERENCE)}</span>);

    expect(container.textContent).toBe(GUIDANCE);
  });

  it('is left as it is when it refers to another address', () => {
    const otherPage = `For additional details, please refer to ${CDF_RBAC_ROLES_DOC_URL}/other`;
    const otherSite = `For additional details, please refer to ${DOC_URL}`;

    expect(linkifyToHtml(`Denied.${otherPage}`)).toContain(`Denied.For additional details`);
    expect(linkifyToHtml(`Denied.${otherSite}`)).toContain(`Denied.For additional details`);
  });

  it('is left as it is when it is worded differently', () => {
    const { container } = render(
      <span>{renderTextWithLinks(`Denied. Please refer to ${CDF_RBAC_ROLES_DOC_URL}`)}</span>
    );

    expect(container.textContent).toBe(`Denied. Please refer to ${ROLES_DOC_LABEL}`);
  });
});

describe('linkifyToHtml', () => {
  it('escapes markup in text without a link', () => {
    expect(linkifyToHtml(`<script>alert("x")</script> & 'y'`)).toBe(
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;y&#39;'
    );
  });

  it('turns an https link into an anchor and escapes the text around it', () => {
    expect(linkifyToHtml(`<b>refer to</b> ${DOC_URL}.`)).toBe(
      `&lt;b&gt;refer to&lt;/b&gt; <a href="${DOC_URL}" target="_blank" rel="noopener noreferrer">${DOC_URL}</a>.`
    );
  });

  it('shows the roles documentation by name, with its address as the hover text', () => {
    expect(linkifyToHtml(`Please refer to ${CDF_RBAC_ROLES_DOC_URL}.`)).toBe(
      `Please refer to <a href="${CDF_RBAC_ROLES_DOC_URL}" title="${CDF_RBAC_ROLES_DOC_URL}" target="_blank" rel="noopener noreferrer">${ROLES_DOC_LABEL}</a>.`
    );
  });

  it('escapes an ampersand inside the link', () => {
    expect(linkifyToHtml('https://example.com/a?b=1&c=2')).toBe(
      '<a href="https://example.com/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">https://example.com/a?b=1&amp;c=2</a>'
    );
  });

  it('ends a link at a quote or an angle bracket, so the link cannot add markup', () => {
    const html = linkifyToHtml(
      `https://example.com/"onmouseover="alert(1) https://example.com/<script>`
    );

    const container = document.createElement('div');
    container.innerHTML = html;
    const links = container.querySelectorAll('a');
    expect(links).toHaveLength(2);
    links.forEach((link) => {
      expect(link.getAttribute('href')).toBe('https://example.com/');
      expect(link.getAttributeNames().sort()).toEqual(['href', 'rel', 'target']);
    });
    expect(container.querySelector('script')).toBeNull();
  });

  it('does not turn other schemes into links', () => {
    expect(linkifyToHtml('http://example.com javascript:alert(1)')).toBe(
      'http://example.com javascript:alert(1)'
    );
  });

  it('does not make a link of a scheme that no address follows', () => {
    expect(linkifyToHtml('https:// https://. (https://)')).toBe('https:// https://. (https://)');
  });

  it('returns an empty string for an empty string', () => {
    expect(linkifyToHtml('')).toBe('');
  });
});
