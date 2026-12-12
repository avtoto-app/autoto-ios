const fs = require('fs');
const plist = 'ios/App/App/Info.plist';
let s = fs.readFileSync(plist, 'utf8');
const add = '\t<key>NSLocationWhenInUseUsageDescription</key>\n\t<string>АвтоТО использует геолокацию, чтобы считать пробег поездки.</string>\n' +
  '\t<key>NSLocationAlwaysAndWhenInUseUsageDescription</key>\n\t<string>АвтоТО считает пробег в фоне, пока вы едете, даже при выключенном экране.</string>\n' +
  '\t<key>UIBackgroundModes</key>\n\t<array>\n\t\t<string>location</string>\n\t</array>\n';
if (!s.includes('UIBackgroundModes')) {
  s = s.replace(/<\/dict>\s*<\/plist>\s*$/, add + '</dict>\n</plist>\n');
}
if (!s.includes('UIBackgroundModes')) throw new Error('Не удалось изменить Info.plist');
fs.writeFileSync(plist, s);
console.log('Info.plist обновлён');
const icon = 'resources/icon-1024.png';
const dst = 'ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png';
if (fs.existsSync(icon) && fs.existsSync(dst)) { fs.copyFileSync(icon, dst); console.log('Иконка заменена'); }
else console.log('Иконка не заменена (стандартная)');
