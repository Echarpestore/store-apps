import fs from 'node:fs';
const apps=JSON.parse(fs.readFileSync('apps.config.json'));
const evidence=JSON.parse(fs.readFileSync('release-evidence.json'));
const selected=process.argv[2];if(selected&&!apps[selected])throw Error('Unknown app');
const blockers=[];
const https=(s)=>{try{const u=new URL(s);return u.protocol==='https:'&&!u.username&&!u.password&&!/example\.(com|org)|localhost|YOUR_|REPLACE|TODO/i.test(s);}catch{return false;}};
for(const [name,c] of Object.entries(apps)){
 if(selected&&selected!==name)continue;
 for(const key of ['privacyUrl','accountDeletionUrl']) if(!https(c[key]))blockers.push(`${name}: provide a real verified HTTPS ${key}`);
 const google=`apps/${name}/android/app/google-services.json`;
 if(!fs.existsSync(google))blockers.push(`${name}: Android Firebase configuration missing`);
 else{
  try{const g=JSON.parse(fs.readFileSync(google));if(g.project_info?.project_id!=='customer-feedback-8ac1d'||!g.client?.some(v=>v.client_info?.android_client_info?.package_name===c.appId))blockers.push(`${name}: Android Firebase configuration mismatch`);}catch{blockers.push(`${name}: invalid Android Firebase configuration`);}
 }
 const plist=`apps/${name}/ios/App/App/GoogleService-Info.plist`;
 if(!fs.existsSync(plist))blockers.push(`${name}: iOS Firebase configuration missing`);
 else{
  const s=fs.readFileSync(plist,'utf8'),value=k=>s.match(new RegExp(`<key>${k}</key>\\s*<string>([^<]+)</string>`))?.[1];
  if(value('BUNDLE_ID')!==c.appId||value('PROJECT_ID')!=='customer-feedback-8ac1d')blockers.push(`${name}: iOS Firebase configuration mismatch`);
  if(!fs.readFileSync(`apps/${name}/ios/App/App.xcodeproj/project.pbxproj`,'utf8').includes('GoogleService-Info.plist in Resources'))blockers.push(`${name}: Firebase plist not in Xcode target resources`);
 }
}
for(const [key,ok] of Object.entries(evidence.checks))if(ok!==true||!evidence.evidence[key])blockers.push(`Release evidence required: ${key}`);
const report={status:blockers.length?'BLOCKED':'REVIEWABLE_FOR_SUBMISSION',blockers};
fs.mkdirSync('build',{recursive:true});fs.writeFileSync('build/release-readiness.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));process.exitCode=blockers.length?1:0;
