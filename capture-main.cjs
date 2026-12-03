'use strict';

function installCapturePermissions(session, desktopCapturer, trustedURL) {
  const canonical = value => {
    try { const url = new URL(value); url.hash = ''; return url.href; } catch { return ''; }
  };
  const expected = canonical(trustedURL);
  if (!expected || new URL(expected).protocol !== 'file:') throw new Error('音频原型只接受明确的本地应用入口');
  const trusted = value => canonical(value) === expected;
  session.setPermissionCheckHandler((contents, permission, _origin, details = {}) => {
    if (!contents || !trusted(contents.getURL())) return false;
    if (details.requestingUrl && !trusted(details.requestingUrl)) return false;
    return permission === 'media' || permission === 'display-capture';
  });
  session.setPermissionRequestHandler((contents, permission, callback, details = {}) => {
    const local = contents && trusted(contents.getURL()) && (!details.requestingUrl || trusted(details.requestingUrl));
    const audioOnly = permission === 'media' && Array.isArray(details.mediaTypes)
      && details.mediaTypes.length > 0 && details.mediaTypes.every(type => type === 'audio');
    callback(Boolean(local && (audioOnly || permission === 'display-capture')));
  });
  session.setDisplayMediaRequestHandler(async (request, callback) => {
    if (!trusted(request.frame?.url) || request.frame?.parent || !request.userGesture || !request.audioRequested) {
      callback({}); return;
    }
    try {
      const screens = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 }, fetchWindowIcons: false });
      if (!trusted(request.frame?.url) || request.frame?.parent) { callback({}); return; }
      // Windows loopback includes other applications. It is not speaker identity
      // detection or isolation of Tencent/Feishu processes.
      callback(screens.length ? { video: screens[0], audio: 'loopback' } : {});
    } catch { callback({}); }
  }, { useSystemPicker: false });
}

module.exports = { installCapturePermissions };
