'use strict';
const path=require('node:path'),fs=require('node:fs');
// Product branding must not change Electron's profile or the key for encrypted settings.
function profilePath(appData, offline, has=fs.existsSync) {
 if(offline)return path.join(appData,'HM-Offline-Practice');
 const current=path.join(appData,'HM'), legacy=path.join(appData,'Interview Assistant Local');
 return !has(path.join(current,'knowledge.sqlite')) && has(path.join(legacy,'knowledge.sqlite')) ? legacy : current;
}
module.exports={profilePath};
