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

import * as React from 'react';
import T from 'i18n-react';

interface ITextSegment {
  text: string;
  isLink: boolean;
}

export const CDF_RBAC_ROLES_DOC_URL =
  'https://cloud.google.com/data-fusion/docs/concepts/rbac-roles-and-permissions';

// Links that are shown by name. A link is matched by its exact URL, so any other link, which
// this code can't name, is shown as its URL.
const LINK_LABEL_KEYS: Record<string, string> = {
  [CDF_RBAC_ROLES_DOC_URL]:
    'features.AuthorizationMessage.rbacDocsMessage.rolesAndPermissionsLabel',
};

const TEXT_PREFIX = 'features.AuthorizationMessage';

// The sentence a Cloud Data Fusion permission error ends with: a reference to the roles
// documentation, which may follow the previous sentence without a space. Only this exact wording
// and address match, so any other message is shown as it is.
const ROLES_DOC_REFERENCE = new RegExp(
  '\\s*For additional details, please refer to ' +
    CDF_RBAC_ROLES_DOC_URL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') +
    '\\.?(?=\\s|$)'
);

const SCHEME = 'https://';
// Only https links are made clickable. The characters excluded here can't appear unescaped in a
// URL, so a match never contains markup.
const HTTPS_URL = /https:\/\/[^\s<>"']+/;
// Punctuation that ends the sentence around a URL, not the URL itself.
const TRAILING_PUNCTUATION = /[.,;:!?)\]]+$/;

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character]);
}

/**
 * Returns the name to show for a link, or undefined for a link that is shown as its URL.
 */
function getLinkLabel(url: string): string | undefined {
  if (!Object.prototype.hasOwnProperty.call(LINK_LABEL_KEYS, url)) {
    return undefined;
  }
  return T.translate(LINK_LABEL_KEYS[url]).toString();
}

/**
 * Replaces the reference to the roles documentation that ends a Cloud Data Fusion permission error
 * with one that also tells the user whom to ask for access.
 */
function addAccessGuidance(text: string): string {
  const match = ROLES_DOC_REFERENCE.exec(text);
  if (match === null) {
    return text;
  }
  const guidance = [
    T.translate(`${TEXT_PREFIX}.rbacRequestAccess`),
    ' ',
    T.translate(`${TEXT_PREFIX}.rbacDocsMessage.prefix`),
    CDF_RBAC_ROLES_DOC_URL,
    T.translate(`${TEXT_PREFIX}.rbacDocsMessage.suffix`),
  ].join('');
  const before = text.slice(0, match.index);
  const after = text.slice(match.index + match[0].length);
  return `${before}${before ? ' ' : ''}${guidance}${after}`;
}

/**
 * Splits text into plain segments and https links, in their original order.
 */
function splitIntoSegments(originalText: string): ITextSegment[] {
  const text = addAccessGuidance(originalText);
  const segments: ITextSegment[] = [];
  const urlPattern = new RegExp(HTTPS_URL.source, 'g');
  let plainStart = 0;
  let match = urlPattern.exec(text);
  while (match !== null) {
    const url = match[0].replace(TRAILING_PUNCTUATION, '');
    if (url.length > SCHEME.length) {
      if (match.index > plainStart) {
        segments.push({ text: text.slice(plainStart, match.index), isLink: false });
      }
      segments.push({ text: url, isLink: true });
      plainStart = match.index + url.length;
    }
    match = urlPattern.exec(text);
  }
  if (plainStart < text.length) {
    segments.push({ text: text.slice(plainStart), isLink: false });
  }
  return segments;
}

/**
 * Renders text for React, with every https link in it as a link that opens in a new tab. A link
 * this code knows by name shows that name; any other shows its URL. Text without a link is
 * returned unchanged.
 */
export function renderTextWithLinks(text: string): React.ReactNode {
  const segments = splitIntoSegments(text);
  if (!segments.some((segment) => segment.isLink)) {
    return text;
  }
  return segments.map((segment, index) => {
    if (!segment.isLink) {
      return <React.Fragment key={index}>{segment.text}</React.Fragment>;
    }
    const label = getLinkLabel(segment.text);
    // A link shown by name keeps its URL as the hover text, so its destination stays visible.
    return (
      <a
        key={index}
        href={segment.text}
        title={label ? segment.text : undefined}
        target="_blank"
        rel="noopener noreferrer"
      >
        {label || segment.text}
      </a>
    );
  });
}

/**
 * Returns the text as HTML that is safe to insert into the page: all markup in it is escaped, and
 * every https link becomes a link that opens in a new tab, labelled as in renderTextWithLinks. For
 * AngularJS code, which can't render React nodes.
 */
export function linkifyToHtml(text: string): string {
  return splitIntoSegments(text)
    .map((segment) => {
      const escaped = escapeHtml(segment.text);
      if (!segment.isLink) {
        return escaped;
      }
      const label = getLinkLabel(segment.text);
      if (!label) {
        return `<a href="${escaped}" target="_blank" rel="noopener noreferrer">${escaped}</a>`;
      }
      // A link shown by name keeps its URL as the hover text, so its destination stays visible.
      const escapedLabel = escapeHtml(label);
      return `<a href="${escaped}" title="${escaped}" target="_blank" rel="noopener noreferrer">${escapedLabel}</a>`;
    })
    .join('');
}
