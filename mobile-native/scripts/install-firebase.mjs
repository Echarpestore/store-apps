import fs from 'node:fs';
import path from 'node:path';
const [name,platform,input]=process.argv.slice(2);
const apps=JSON.parse(fs.readFileSync('apps.config.json'));
if(!apps[name]||!['android','ios'].includes(platform)||!input) throw Error('Usage: node scripts/install-firebase.mjs echarpe|glow android|ios /path/to/config');
const config=apps[name],project='customer-feedback-8ac1d';
const data=fs.readFileSync(input,'utf8');
if(platform==='android'){
  const parsed=JSON.parse(data);
  if(parsed.project_info?.project_id!==project||!parsed.client?.some(c=>c.client_info?.android_client_info?.package_name===config.appId)) throw Error('Firebase project or Android package does not match this app.');
  fs.writeFileSync(`apps/${name}/android/app/google-services.json`,data);
}else{
  const string=(key)=>data.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`))?.[1];
  if(string('PROJECT_ID')!==project||string('BUNDLE_ID')!==config.appId) throw Error('Firebase project or iOS bundle ID does not match this app.');
  fs.writeFileSync(`apps/${name}/ios/App/App/GoogleService-Info.plist`,data);
  const file=`apps/${name}/ios/App/App.xcodeproj/project.pbxproj`;
  let pbx=fs.readFileSync(file,'utf8');
  if(!pbx.includes('GoogleService-Info.plist')){
    pbx=pbx.replace('/* End PBXBuildFile section */','EE0000000000000000000003 /* GoogleService-Info.plist in Resources */ = {isa = PBXBuildFile; fileRef = EE0000000000000000000004 /* GoogleService-Info.plist */; };\n/* End PBXBuildFile section */');
    pbx=pbx.replace('/* End PBXFileReference section */','EE0000000000000000000004 /* GoogleService-Info.plist */ = {isa = PBXFileReference; lastKnownFileType = text.plist.xml; path = "GoogleService-Info.plist"; sourceTree = "<group>"; };\n/* End PBXFileReference section */');
    pbx=pbx.replace('504EC3131FED79650016851F /* Info.plist */,','504EC3131FED79650016851F /* Info.plist */,\nEE0000000000000000000004 /* GoogleService-Info.plist */,');
    pbx=pbx.replace('504EC30F1FED79650016851F /* Assets.xcassets in Resources */,','504EC30F1FED79650016851F /* Assets.xcassets in Resources */,\nEE0000000000000000000003 /* GoogleService-Info.plist in Resources */,');
    fs.writeFileSync(file,pbx);
  }
}
console.log(`Installed verified ${platform} Firebase configuration for ${config.name}. No credentials printed.`);
