/*
 * Copyright © 2015-2017 Cask Data, Inc.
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

angular.module(PKG.name + '.services')
  .factory('myAlertOnValium', function($alert, $window, $sce) {
    var isAnAlertOpened = false,
        alertObj;

    var SUCCESS_ALERT_DURATION = 3; // duration amount in seconds

    // Returns the message as HTML with its markup escaped and its links clickable. An alert is a
    // single line that cuts off long text, so a message with a link is marked to wrap instead.
    function toAlertHtml(message) {
      var html = window.CaskCommon.linkifyToHtml(message);
      if (html.indexOf('<a href=') === -1) {
        return html;
      }
      return '<span class="alert-text-with-link">' + html + '</span>';
    }

    // Shows a message that isn't a string the way ng-bind does: as JSON, or as nothing if it
    // has no value.
    function toTrustedAlertHtml(message) {
      var text = message;
      if (!angular.isString(message)) {
        text = (message !== null && angular.toJson(message)) || '';
      }
      return $sce.trustAsHtml(toAlertHtml(text));
    }

    function show(obj) {
      if (alertObj) {
        alertObj.hide();
      }

      obj.duration = obj.type === window.CaskCommon.ALERT_STATUS.Success || obj.type === window.CaskCommon.ALERT_STATUS.Info ? SUCCESS_ALERT_DURATION : false;
      // $alert renders the content as HTML.
      var alertOptions = angular.extend({}, obj);
      if (typeof obj.content === 'string') {
        alertOptions.content = toAlertHtml(obj.content);
      }
      alertObj = $alert(alertOptions);
      if (obj.templateUrl) {
        var templateScope = obj.templateScope;
        if (templateScope && angular.isArray(templateScope.content)) {
          // The error template renders each message as HTML.
          templateScope = angular.extend({}, templateScope, {
            content: templateScope.content.map(toTrustedAlertHtml)
          });
        }
        alertObj.$scope.templateScope = templateScope;
      }

       // Scroll to top so that user doesn't miss an alert
      $window.scrollTo(0, 0);
    }
    function destroy() {
      alertObj.hide();
    }
    function getisAnAlertOpened() {
      return isAnAlertOpened;
    }

    return {
      show: show,
      isAnAlertOpened: getisAnAlertOpened,
      destroy: destroy
    };
  });
