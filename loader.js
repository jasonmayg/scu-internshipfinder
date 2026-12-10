/* Data loading: reads the Career Center Google Sheet; falls back to the snapshot in /data. */
const CONFIG = window.SITE_CONFIG || {};
let DATA_SOURCE = "";
function parseCSV(text){
  const rows=[]; let row=[], f="", q=false;
  for(let i=0;i<text.length;i++){ const c=text[i];
    if(q){ if(c==='"'){ if(text[i+1]==='"'){ f+='"'; i++; } else q=false; } else f+=c; }
    else if(c==='"') q=true; else if(c===','){ row.push(f); f=""; }
    else if(c==='\n'||c==='\r'){ if(c==='\r'&&text[i+1]==='\n') i++; row.push(f); rows.push(row); row=[]; f=""; }
    else f+=c; }
  if(f!==""||row.length){ row.push(f); rows.push(row); }
  return rows.filter(r=>r.some(x=>x.trim()!==""));
}
function toObjects(rows){ const h=rows[0].map(x=>x.trim()); return rows.slice(1).map(r=>Object.fromEntries(h.map((k,i)=>[k,(r[i]||"").trim()]))); }
const MON={jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12};
function iso(y,m,d){ return `${y}-${String(m).padStart(2,"0")}-${String(d).padStart(2,"0")}`; }
function parseDate(s){ if(!s) return ""; s=s.trim(); let m;
  if((m=s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return iso(m[1],m[2],m[3]);
  if((m=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/))) return iso(m[3],m[1],m[2]);
  if((m=s.match(/^([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})$/))&&MON[m[1].toLowerCase()]) return iso(m[3],MON[m[1].toLowerCase()],m[2]);
  return ""; }
const split=(s,sep)=>s?s.split(sep).map(x=>x.trim()).filter(Boolean):[];
const BAY=/San Francisco|Berkeley|Oakland|Livermore|Mountain View|Sunnyvale|Palo Alto|Menlo Park|Foster City|San Jose|Santa Clara|Redwood City|San Mateo|Fremont|Cupertino/i;
function guessRegions(loc){ if(/virtual|remote/i.test(loc)) return ["Virtual"]; if(BAY.test(loc)) return ["San Francisco Bay Area"]; if(/California/i.test(loc)) return ["California (outside the Bay Area)"]; if(/Canada|Ontario|British Columbia|Alberta|Quebec/i.test(loc)) return ["Canada"]; return ["Other U.S. states"]; }
function termFrom(ptype){ if(/2028/.test(ptype)) return "Summer 2028"; if(/Summer 2027|Research/i.test(ptype)) return "Summer 2027"; return "Programs and events"; }
const TERM_NOTE={"Summer 2028":"Internship in Summer 2028, the summer after junior year. Firms recruit current sophomores for it now.","Summer 2027":"Internship in Summer 2027, the summer after sophomore year.","Programs and events":"Short program or event; see the posting for dates."};
function toRecord(o){
  const company=o["Company"], url=o["Official Application Link"]; if(!company||!url) return null;
  if(/closed|hidden|remove/i.test(o["Status"]||"")) return null;
  const ptype=o["Program Type"]||"Paid internship, Summer 2027";
  const term=o["Internship Timing"]||termFrom(ptype);
  const tn=(o["Timing Note (Class of 2029)"]||"").replace(/^For Class of 2029 \(current sophomores\)\.\s*/,"")||TERM_NOTE[term]||"";
  const loc=o["Location"]||o["All Locations"]||"";
  const dlRaw=o["Application Deadline"]||""; const dl=parseDate(dlRaw);
  const kind=dl?"date":(/rolling/i.test(dlRaw)?"rolling":"notlisted");
  const ph=parseFloat(String(o["Pay (hourly equivalent, for sorting)"]||"").replace(/[$,]/g,""));
  return { company, title:o["Position or Program"]||"", ptype, term, term_note:tn, class_note:"For Class of 2029 (current sophomores)",
    majors:split(o["Major Group"],",").length?split(o["Major Group"],","):["All majors"], function:o["Job Function"]||"", industry:o["Industry"]||"Other", specialty:o["Specialty"]||"",
    loc_display:loc, locations:split(o["All Locations"]||loc,";"), states:split(o["States"],";"), regions:split(o["Regions"],";").length?split(o["Regions"],";"):guessRegions(loc),
    arrangement:o["Work Arrangement"]||(/virtual|remote/i.test(loc)?"Virtual":"On-site"), citizenship:o["Citizenship Requirement"]||"Not stated on posting",
    posted:parseDate(o["Date Posted"]), posted_note:o["Date Posted Note"]||(o["Date Posted"]&&!parseDate(o["Date Posted"])?o["Date Posted"]:""),
    deadline:dl, deadline_kind:kind, deadline_short:kind==="rolling"?"Apply early; closes when filled":kind==="notlisted"?"Check posting; apply early":"",
    deadline_note:o["Deadline Details"]||"", pay:o["Pay"]||"Not published", pay_hourly:isNaN(ph)?null:ph,
    who:o["Who They Hire"]||"", work:o["What the Work Is"]||"", history:o["Company History for This Role"]||"",
    verification:(o["Last Checked"]&&/Open on the official site/i.test(o["Check Notes"]||""))?`Official job site checked automatically on ${o["Last Checked"]}`:(o["Verification"]||"Added by Career Center staff"), url };
}
function toWatch(o){ if(!o["Organization"]) return null;
  const t=new Date(); t.setDate(t.getDate()+1); const tomorrow=iso(t.getFullYear(),t.getMonth()+1,t.getDate());
  let r=parseDate(o["Reminder Date"]); if(!r||r<tomorrow) r=tomorrow;
  return [o["Organization"],o["Program"]||"",o["Expected to Open"]||"",o["Major Group"]||"",o["Location"]||"",o["Pay"]||"",o["Notes"]||"",o["Official Link"]||"",r]; }
async function fetchCSV(url){ const r=await fetch(url,{cache:"no-store"}); if(!r.ok) throw new Error(r.status); const t=await r.text(); if(/^\s*</.test(t)) throw new Error("not csv"); const rows=parseCSV(t); if(rows.length<2) throw new Error("empty"); return toObjects(rows); }
function sheetURL(tab){ return `https://docs.google.com/spreadsheets/d/${CONFIG.sheetId}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(tab)}`; }
async function loadAll(){
  const today=(()=>{const d=new Date();return iso(d.getFullYear(),d.getMonth()+1,d.getDate());})();
  let pos=null, wat=null;
  const posURL = CONFIG.positionsCsvUrl || (CONFIG.sheetId && sheetURL(CONFIG.positionsTab||"Open Positions"));
  const watURL = CONFIG.watchCsvUrl || (CONFIG.sheetId && sheetURL(CONFIG.watchTab||"Watch List"));
  if(posURL){ try{ [pos,wat]=await Promise.all([fetchCSV(posURL), watURL?fetchCSV(watURL).catch(()=>null):Promise.resolve(null)]); DATA_SOURCE="live"; }catch(e){ pos=null; } }
  if(!pos){ pos=await fetchCSV("data/positions.csv"); wat=await fetchCSV("data/watch.csv").catch(()=>[]); DATA_SOURCE="snapshot"; }
  else if(!wat){ wat=await fetchCSV("data/watch.csv").catch(()=>[]); }
  DATA=pos.map(toRecord).filter(Boolean).filter(r=>!(r.deadline_kind==="date"&&r.deadline<today));
  WATCH=(wat||[]).map(toWatch).filter(Boolean);
}
async function boot(){
  const st=document.getElementById("dataStatus");
  try{ await loadAll(); }catch(e){ st.textContent="Could not load data. Refresh the page or contact the Career Center."; return; }
  const t=new Date().toLocaleString([], {month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});
  let upd=""; try{ const m=await (await fetch("data/meta.json",{cache:"no-store"})).json(); if(m.updated) upd=new Date(m.updated).toLocaleString([], {month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit"}); }catch(e){}
  st.textContent = DATA_SOURCE==="live" ? `Live data from the Career Center sheet, loaded ${t}` : (upd ? `Data from the Career Center sheet, last updated ${upd}` : `Data from the Career Center sheet`);
  prep(); renderWatch(); stats(); render();
}
