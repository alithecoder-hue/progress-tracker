/* Real data only under exact artifact UI. No sample values anywhere:
   every number computed from laptop state or native phone usage, else —. */
(function(){
'use strict';
var bridge=window.AndroidMarkbook||null;
function base(){try{if(bridge&&bridge.getBaseUrl)return bridge.getBaseUrl()}catch(e){}return 'http://100.91.30.63:17321'}
function $(s){return document.querySelector(s)} function $all(s){return Array.prototype.slice.call(document.querySelectorAll(s))}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function key(d){return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')}
function today(){return key(new Date())} function addDays(k,n){var d=new Date(k+'T12:00:00');d.setDate(d.getDate()+n);return key(d)}
function fmtMin(m){m=Math.max(0,Math.round(m||0));var h=Math.floor(m/60),mm=m%60;if(!h)return mm+(mm===1?' min':' mins');if(!mm)return h+(h===1?' hour':' hours');return h+(h===1?' hour ':' hours ')+mm+(mm===1?' min':' mins')}
function fmtMinShort(m){m=Math.max(0,Math.round(m||0));var h=Math.floor(m/60),mm=m%60;return h?(mm?h+'h '+mm+'m':h+'h'):mm+'m'}
function store(k,v){try{if(bridge&&bridge.storageSet)bridge.storageSet(k,v);else localStorage.setItem(k,v)}catch(e){}}
function readStore(k){try{if(bridge&&bridge.storageGet)return bridge.storageGet(k)||'';return localStorage.getItem(k)||''}catch(e){return ''}}
var S=null,online=false,phone=null,realTasks=[],queue=[];
try{queue=JSON.parse(readStore('mb-queue')||'[]')}catch(e){queue=[]}
function saveQueue(){if(queue.length>50)queue=queue.slice(-50);store('mb-queue',JSON.stringify(queue))}
function setText(id,t){var e=document.getElementById(id);if(e)e.textContent=t}
function setMeter(id,p){var e=document.getElementById(id);if(e)e.style.width=Math.max(0,Math.min(100,p||0))+'%'}

/* ---------- German: 60 A1 words, 5/day rotating by date ---------- */
var WORDS=[["der Apfel","the apple","Der Apfel ist rot."],["das Wasser","the water","Ich trinke Wasser."],["der Hund","the dog","Der Hund ist klein."],["die Zeit","the time","Die Zeit vergeht schnell."],["das Haus","the house","Das Haus ist groß."],["der Freund","the friend","Mein Freund hilft mir."],["die Arbeit","the work","Die Arbeit beginnt um neun."],["das Buch","the book","Das Buch ist interessant."],["der Tag","the day","Heute ist ein guter Tag."],["die Nacht","the night","Die Nacht ist ruhig."],["das Geld","the money","Das Geld liegt auf dem Tisch."],["der Weg","the way","Der Weg ist lang."],["die Stadt","the city","Die Stadt ist laut."],["das Leben","the life","Das Leben ist schön."],["der Kopf","the head","Mein Kopf tut weh."],["die Hand","the hand","Gib mir deine Hand."],["das Herz","the heart","Mein Herz schlägt schnell."],["der Morgen","the morning","Am Morgen trinke ich Tee."],["die Sprache","the language","Deutsch ist eine Sprache."],["das Ziel","the goal","Mein Ziel ist klar."],["der Mut","courage","Mut ist, weiterzumachen."],["die Geduld","patience","Geduld hilft beim Lernen."],["die Schule","the school","Die Schule beginnt früh."],["der Lehrer","the teacher","Der Lehrer erklärt gut."],["die Frage","the question","Ich habe eine Frage."],["die Antwort","the answer","Die Antwort ist richtig."],["das Essen","the food","Das Essen ist warm."],["der Kaffee","the coffee","Der Kaffee ist heiß."],["die Milch","the milk","Die Milch ist frisch."],["das Brot","the bread","Das Brot liegt hier."],["der Tisch","the table","Der Tisch ist rund."],["der Stuhl","the chair","Der Stuhl ist bequem."],["die Tür","the door","Die Tür ist offen."],["das Fenster","the window","Das Fenster ist sauber."],["der Schlüssel","the key","Wo ist der Schlüssel?"],["die Straße","the street","Die Straße ist breit."],["das Auto","the car","Das Auto fährt schnell."],["der Zug","the train","Der Zug kommt um zehn."],["die Reise","the trip","Die Reise war schön."],["das Wetter","the weather","Das Wetter ist gut heute."],["die Sonne","the sun","Die Sonne scheint."],["der Regen","the rain","Der Regen ist kalt."],["der Winter","the winter","Im Winter ist es kalt."],["der Sommer","the summer","Im Sommer ist es warm."],["die Familie","the family","Meine Familie ist groß."],["die Mutter","the mother","Meine Mutter kocht gut."],["der Vater","the father","Mein Vater arbeitet viel."],["das Kind","the child","Das Kind spielt draußen."],["die Schwester","the sister","Meine Schwester lernt Deutsch."],["der Bruder","the brother","Mein Bruder ist jung."],["die Gesundheit","health","Gesundheit ist wichtig."],["der Körper","the body","Sport ist gut für den Körper."],["die Übung","the exercise","Die Übung ist leicht."],["das Wort","the word","Dieses Wort ist neu."],["der Satz","the sentence","Der Satz ist kurz."],["die Geschichte","the story","Die Geschichte ist spannend."],["die Musik","the music","Ich liebe Musik."],["der Film","the film","Der Film beginnt jetzt."],["die Zukunft","the future","Die Zukunft beginnt heute."],["der Anfang","the beginning","Der Anfang ist schwer."]];
var gIdx=0,gDay=Math.floor((Date.now()-new Date().getTimezoneOffset()*60000)/86400000),gWords=[];
for(var gi=0;gi<5;gi++)gWords.push(WORDS[(gDay*5+gi)%WORDS.length]);
var gKnown={};try{gKnown=JSON.parse(readStore('mb-german-known')||'{}')}catch(e){}
function renderGerman(){
 var w=gWords[gIdx],page=$('[data-page="german"]');if(!page)return;
 var tag=page.querySelector('.tag');if(tag)tag.textContent='Word '+(gIdx+1)+' of 5 today · A1';
 var bw=page.querySelector('.bigword');if(bw)bw.textContent=w[0];
 var pr=page.querySelector('.pron');if(pr)pr.textContent=w[1];
 var ex=page.querySelector('.card .sub');if(ex)ex.textContent='„'+w[2]+'“';
 var known=gWords.filter(function(x){return gKnown[x[0]]}).length;
 setText('germanStreak',known+' of 5 words known today');
 // match: current word + 3 rotating distractors
 var chips=document.getElementById('matchChips');
 if(chips){chips.innerHTML='';var opts=[w[1]];for(var i=1;i<4;i++)opts.push(gWords[(gIdx+i)%5][1]);
  opts.sort(function(a,b){return (a.length*7+gDay)%5-(b.length*7+gDay)%5});
  opts.forEach(function(o){var b=document.createElement('button');b.className='chip';b.textContent=o;
   b.onclick=function(){if(o===w[1]){b.classList.add('right');setText('matchHint','Correct ✓');gKnown[w[0]]=true;store('mb-german-known',JSON.stringify(gKnown));report('german-word','German word learned: '+w[0]+' = '+w[1]);renderGermanStats()}
    else{b.classList.add('sel');setText('matchHint','Not quite — try again')}};
   chips.appendChild(b)});}
 var q=page.querySelector('.card p[style]');if(q)q.textContent='„'+w[0]+'“ means…';
}
function renderGermanStats(){var known=gWords.filter(function(x){return gKnown[x[0]]}).length;setText('germanStreak',known+' of 5 words known today')}

/* ---------- connection / sync ---------- */
function setConn(on){
 online=on;var d=new Date();
 var label=on?'● Connected':'○ Offline — will sync';
 var sub=document.getElementById('headSub');
 if(sub)sub.innerHTML=d.toLocaleDateString([],{weekday:'short',day:'numeric',month:'short'})+' · <span class="conn">'+label+'</span>';
 setText('profileConn',on?'● Connected · synced '+d.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}):'○ Offline — changes will sync automatically');
 setText('profileConnVal',on?'Connected':'Offline');
 setText('phoneConn',on?'Connected to your laptop · reporting automatically':'Offline — reporting will resume automatically');
 var av=document.getElementById('avatarBtn');if(av)av.setAttribute('aria-label','Profile — Ali, '+(on?'connected':'offline'));
}
function fetchT(url,opts,ms){opts=opts||{};
 if(typeof AbortController==='undefined')return fetch(url,opts);
 var c=new AbortController();opts.signal=c.signal;
 var t=setTimeout(function(){c.abort()},ms||6000);
 return fetch(url,opts).then(function(r){clearTimeout(t);return r},
  function(e){clearTimeout(t);throw e});}
function post(path,body,queueable){
 return fetchT(base()+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body||{})},7000)
 .then(function(r){if(!r.ok)throw new Error(r.status);return r.json().catch(function(){return{}})})
 .then(function(j){setConn(true);return j})
 .catch(function(e){setConn(false);var code=parseInt(e&&e.message,10);if(queueable&&!(code>=400&&code<500)){queue.push({path:path,body:body,at:Date.now()});saveQueue()}throw e});
}
var flushing=false;
function flushQueue(){if(flushing||!queue.length)return;flushing=true;var item=queue[0];
 post(item.path,item.body,false).then(function(){queue.shift();saveQueue();flushing=false;flushQueue();load()})
 .catch(function(e){flushing=false;
  // Poison item (4xx except auth): drop it so FIFO never blocks forever.
  var code=parseInt(e&&e.message,10);
  if(code>=400&&code<500&&code!==401&&code!==403){queue.shift();saveQueue();flushQueue()}});}
function report(type,msg){if(bridge&&bridge.reportEvent){try{bridge.reportEvent(type,msg,'false');return}catch(e){}}
 post('/api/phone-report',{type:type,message:msg,important:false},true).catch(function(){});}
function load(){
 return fetchT(base()+'/api/progress',{},7000).then(function(r){if(!r.ok)throw 0;return r.json()})
 .then(function(j){S=j.data||j.state||j;if(S&&S.phoneLock)S.phoneLock={active:!!S.phoneLock.active,expiresAt:S.phoneLock.expiresAt||null};
  store('mb-state',JSON.stringify(S));setConn(true);apply();flushQueue()})
 .catch(function(){setConn(false);if(!S){try{var c=readStore('mb-state');if(c){S=JSON.parse(c);apply()}}catch(e){}}});
}

/* ---------- real computations ---------- */
function logs(){return (S&&S.logs)||[]} function tasksAll(){return (S&&S.tasks)||[]}
function doneOn(k){var ids={};logs().forEach(function(l){if(l.date===k&&l.status==='done')ids[l.taskId]=1});return Object.keys(ids).length}
function dailyTasks(){return tasksAll().filter(function(t){return (t.level||'daily')==='daily'})}
function ratioOn(k){var d=dailyTasks();return d.length?doneOn(k)/d.length:0}
function streakCalc(match){var s=0,k=today();if(!match(k))k=addDays(k,-1);while(match(k)){s++;k=addDays(k,-1);if(s>3650)break}return s}
function bestStreak(){var days={};logs().forEach(function(l){if(l.status==='done'&&l.date)days[l.date]=1});
 var best=0,cur=0,k=addDays(today(),-364);for(var i=0;i<365;i++){cur=days[k]?cur+1:0;best=Math.max(best,cur);k=addDays(k,1)}return best}
function focusOn(k){return ((S&&S.focus)||[]).filter(function(f){return f.date===k&&f.kind==='focus'}).reduce(function(n,f){return n+(f.minutes||0)},0)}
function actOn(k){return ((S&&S.activity)||[]).filter(function(a){return a.date===k})}
function actMin(k,re,verdict){return actOn(k).filter(function(a){return(!re||re.test((a.category||'')+' '+(a.app||'')+' '+(a.title||'')+' '+(a.site||'')))&&(!verdict||a.verdict===verdict)}).reduce(function(n,a){return n+(a.minutes||0)},0)}
function apply(){
 if(!S)return;var tk=today(),daily=dailyTasks(),done=doneOn(tk);
 var momentum=daily.length?Math.round(done/daily.length*100):null;
 var momWeek=daily.length?Math.round((ratioOn(tk)-ratioOn(addDays(tk,-7)))*100):null;
 var streak=streakCalc(function(k){return doneOn(k)>0});
 var focus=focusOn(tk),focusY=focusOn(addDays(tk,-1));
 var hr=new Date().getHours();
 setText('greet',(hr<12?'Good morning':hr<17?'Good afternoon':'Good evening')+', Ali');
 setText('homeSub',daily.length?done+' of '+daily.length+' daily tasks done so far.':'No daily tasks yet — quick-add one in Daily.');
 setText('kpiMomentum',momentum==null?'—':momentum);
 setText('kpiMomentumSub',momentum==null?'No daily tasks yet':(momWeek>0?'▲ '+momWeek+' vs last week':momWeek<0?'▼ '+Math.abs(momWeek)+' vs last week':'Same as last week'));
 setText('kpiStreak',streak+(streak===1?' day':' days'));setText('kpiStreakSub','Best: '+bestStreak()+' days');
 setText('kpiToday',daily.length?done+' / '+daily.length:'—');setText('kpiTodaySub',daily.length?(daily.length-done)+' tasks left':'No daily tasks yet');
 setText('kpiFocus',fmtMin(focus));setText('kpiFocusSub',focus===focusY?'Same as yesterday':(focus>focusY?'▲ ':'▼ ')+fmtMin(Math.abs(focus-focusY))+' vs yesterday');
 setText('profStreak',streak+(streak===1?' day':' days'));setText('profMomentum',momentum==null?'—':momentum);
 setText('profToday',daily.length?done+' / '+daily.length:'—');
 // deadline (real field is due, fallback dueDate)
 var deadlines=tasksAll().map(function(t){return{t:t,due:t.due||t.dueDate}}).filter(function(x){return x.due&&x.due>=tk})
  .sort(function(a,b){return a.due<b.due?-1:1});
 if(deadlines.length){var days=Math.round((new Date(deadlines[0].due+'T12:00:00')-new Date(tk+'T12:00:00'))/86400000);
  setText('importantTitle',deadlines[0].t.title);
  setText('importantText',days===0?'Due today.':days===1?'Due tomorrow.':'Due in '+days+' days ('+deadlines[0].due+').');
 }else{setText('importantTitle','No upcoming deadline');setText('importantText','Add a due date on your laptop and it will appear here.')}
 // momentum graph 14 real days
 var pts=[];for(var i=13;i>=0;i--)pts.push(Math.round(ratioOn(addDays(tk,-i))*100));
 var line=pts.map(function(v,i){return (i?'L':'M')+Math.round(i*320/13)+','+Math.round(112-v*0.92)}).join(' ');
 var ml=document.getElementById('momLine'),mf=document.getElementById('momFill'),md=document.getElementById('momDot');
 if(ml)ml.setAttribute('d',line);if(mf)mf.setAttribute('d',line+' L320,118 L0,118 Z');
 if(md){md.setAttribute('cx','320');md.setAttribute('cy',String(Math.round(112-pts[13]*0.92)))}
 setText('momToday','Today · '+(momentum==null?'—':momentum));
 // balance donut from today's real activity categories
 var study=actMin(tk,/study|course|university|learning/i),german=actMin(tk,/german|duolingo/i),coding=actMin(tk,/coding|github|vs code|leetcode/i);
 var tot=study+german+coding,circ=201,off=0;
 [['donut1',study],['donut2',german],['donut3',coding]].forEach(function(pair){var el=document.getElementById(pair[0]);if(!el)return;
  var len=tot?pair[1]/tot*circ:0;el.setAttribute('stroke-dasharray',len+' '+circ);el.setAttribute('stroke-dashoffset',String(-off));off+=len});
 setText('bal1','Study · '+(tot?Math.round(study/tot*100)+'%':'—'));
 setText('bal2','German · '+(tot?Math.round(german/tot*100)+'%':'—'));
 setText('bal3','Coding · '+(tot?Math.round(coding/tot*100)+'%':'—'));
 // week bars last 7 real days: study/german/coding minutes
 var wb=document.getElementById('weekBars');if(wb){wb.innerHTML='';
  for(var d=6;d>=0;d--){var k=addDays(tk,-d),a=actMin(k,/study|course|university/i),b=actMin(k,/german|duolingo/i),c=actMin(k,/coding|github|vs code/i);
   var t=a+b+c,h=t?Math.max(8,Math.min(78,t)):3;
   var col=document.createElement('div');col.className='barcol'+(d===0?' today':'');
   col.innerHTML='<div class="stack" style="height:'+h+'px"><i style="background:#8b6cf0;height:'+(t?a/t*100:0)+'%"></i><i style="background:#ff7f5c;height:'+(t?b/t*100:0)+'%"></i><i style="background:#5ea8f2;height:'+(t?c/t*100:0)+'%"></i></div><span>'+'SMTWTFS'[new Date(k+'T12:00:00').getDay()]+'</span>';
   wb.appendChild(col)}}
 // consistency heat 112 real days
 var heat=document.getElementById('heat');if(heat){heat.innerHTML='';
  for(var h=111;h>=0;h--){var r=ratioOn(addDays(tk,-h)),el=document.createElement('i');
   el.className=r>=.8?'l4':r>=.55?'l3':r>=.3?'l2':r>0?'l1':'';heat.appendChild(el)}}
 // hour x day from real activity timestamps (7 rows x 12 two-hour blocks)
 var grid=[];for(var r2=0;r2<7;r2++)grid.push(new Array(12).fill(0));
 ((S&&S.activity)||[]).forEach(function(a){if(!a.at)return;var dt=new Date(a.at);if(isNaN(dt))return;grid[(dt.getDay()+6)%7][Math.floor(dt.getHours()/2)]+=a.minutes||1});
 logs().forEach(function(l){if(!l.at)return;var dt=new Date(l.at);if(isNaN(dt))return;grid[(dt.getDay()+6)%7][Math.floor(dt.getHours()/2)]+=l.minutes||5});
 var hh=document.getElementById('hourHeat'),max=0,best={v:0,r:0,c:0};
 grid.forEach(function(row,r){row.forEach(function(v,c){max=Math.max(max,v);if(v>best.v)best={v:v,r:r,c:c}})});
 if(hh){hh.innerHTML='';grid.forEach(function(row){row.forEach(function(v){var e=document.createElement('i');
   var f=max?v/max:0;e.style.background=f>.8?'#ff7f5c':f>.55?'#8b6cf0':f>.3?'#a88cff':f>0?'#cfc3f7':'#e3def5';hh.appendChild(e)})})}
 setText('bestWindow',best.v?'Your sharpest window is '+(best.c*2)+'–'+(best.c*2+2)+'h on '+['Mon','Tue','Wed','Thu','Fri','Sat','Sun'][best.r]+'s, from real activity.':'Not enough activity yet to learn your best window.');
 // inferred energy from real learning vs waste + phone waste
 var learn=actMin(tk,null,'learning')+actMin(tk,null,'productive'),waste=actMin(tk,null,'waste');
 if(phone&&phone.usage){learn+=phone.usage.learningMinutes||0;waste+=phone.usage.wasteMinutes||0}
 if(learn+waste>0){var energy=Math.round(learn/(learn+waste)*100),risk=Math.round(waste/(learn+waste)*100);
  setText('energyPct',energy+'%');setText('energyLabel',energy>=65?'High':energy>=40?'Steady':'Low');
  setMeter('energyMeter',energy);setText('distractLabel',risk>=50?'High':risk>=25?'Medium':'Low');setMeter('distractMeter',risk);
  var arc=document.getElementById('energyArc');if(arc)arc.setAttribute('stroke-dasharray',(energy/100*226)+' 226');
  setText('energyHint',energy>=65?'Good moment for one hard task.':energy>=40?'Steady — finish one open task.':'Waste is winning today — one small useful step now.');
 }else{setText('energyPct','—');setText('energyLabel','No data yet');setText('distractLabel','No data yet')}
 renderTasksReal();renderTaskActions();renderCodingCareer();renderReviews();renderSearchNotifs(deadlines);
}
/* tasks */
function renderTasksReal(){
 var tk=today(),doneIds={};logs().forEach(function(l){if(l.date===tk&&l.status==='done')doneIds[l.taskId]=1});
 realTasks=dailyTasks().map(function(t){return{id:t.id,title:t.title,done:!!doneIds[t.id],t:t}});
 if(typeof tasks!=='undefined'){tasks.length=0;realTasks.forEach(function(rt){
   tasks.push([rt.title,(rt.t.category||'Daily')+(rt.t.due?' · due '+rt.t.due:''),rt.t.priority==='High'?'hot':'',rt.t.priority==='High'?'Urgent':'Today',rt.done])});
  doneBase=0;if(typeof renderTasks==='function')renderTasks();}
}

/* Phone task actions: complete / skip / undo, all levels, offline-queued,
   idempotent opIds so streak/momentum/XP never double-count. */
function taskOp(action,t){
 var opId='phone-'+t.id+'-'+action+'-'+Date.now()+'-'+Math.floor(Math.random()*1e6);
 var body={taskId:t.id,title:t.title,opId:opId,via:'phone'};
 if(action==='skip')body.reason='Skipped on phone';
 post('/api/'+action,body,true)
  .then(function(){if(typeof toast==='function')toast(action==='complete'?'Done ✓ synced to laptop':action==='skip'?'Skipped · synced':'Undone · synced');load()})
  .catch(function(){if(typeof toast==='function')toast('Offline — queued, will sync automatically')});
}
function actionBar(t,state){
 return '<div class="task-actions" style="display:flex;gap:8px;margin:4px 0 12px">'+
  (state!=='done'?'<button class="cta" style="flex:1" data-task-op="complete" data-id="'+t.id+'">✓ Done</button>':'')+
  (state==='open'?'<button class="cta soft" style="flex:1" data-task-op="skip" data-id="'+t.id+'">Skip</button>':'')+
  (state!=='open'?'<button class="cta soft" style="flex:1" data-task-op="undo" data-id="'+t.id+'">Undo</button>':'')+
  (!t.plan?'<button class="cta soft" data-task-edit="'+t.id+'">Edit</button><button class="cta soft" data-task-del="'+t.id+'">Delete</button>':'<span class="sub">Plan task</span>')+'</div>';
}
function renderTaskActions(){
 var tk=today(),list=document.getElementById('taskList');if(!list)return;
 var rows=list.querySelectorAll('.row');
 realTasks.forEach(function(rt,i){
   var row=rows[i];if(!row||row.nextSibling&&row.nextSibling.className==='task-actions')return;
   var log=logs().filter(function(l){return l.taskId===rt.id&&l.date===tk})[0];
   row.insertAdjacentHTML('afterend',actionBar(rt.t,log?(log.status==='done'?'done':'skipped'):'open'));
 });
 // Weekly + monthly/plan tasks actionable on phone too
 var host=document.getElementById('planTasks');
 if(!host){host=document.createElement('div');host.id='planTasks';list.parentNode.insertBefore(host,list.nextSibling);}
 var plan=tasksAll().filter(function(x){return x.level==='weekly'||x.level==='monthly'});
 host.innerHTML='<div class="card"><div class="head"><h3>Weekly & plan tasks</h3><span class="tag">'+plan.length+'</span></div>'+
  plan.map(function(x){
    var log=logs().filter(function(l){return l.taskId===x.id&&l.date>=addDays(tk,-31)})[0];
    var st=log?(log.status==='done'?'done':'skipped'):'open';
    return '<div class="limit">'+esc(x.title)+' <span>'+x.level+' · '+st+'</span></div>'+actionBar(x,st);
  }).join('')+'</div>'+
  '<div class="card"><div class="head"><h3>Daily lanes</h3><span class="tag">Balanced</span></div>'+
  '<p class="sub">YouTube: Du und Du Mon–Fri + weekend · Stille Denker midweek · Colombia weekly · Sunday review.<br>'+
  'Ubuntu pro tip 10 min · AI discovery 10 min · IT fundamentals 20 min · Coding rotation · Coursera 1 hour.<br>'+
  'Random video 15-30 min today: <strong>'+['Study','MS / PhD abroad','Life abroad','Podcast','Technology','Skill','Funny','Wildcard'][Math.floor((Date.now()-new Date(new Date().getFullYear(),0,0))/86400000)%8]+'</strong> — one long-form video, Shorts do not count, auto-detected at 15 mins. Small lanes, no overload.</p></div>';
}
document.addEventListener('click',function(e){
 var ed=e.target.closest&&e.target.closest('[data-task-edit],[data-task-del]');
 if(ed){e.stopPropagation();e.preventDefault();
   var id=ed.dataset.taskEdit||ed.dataset.taskDel;
   var task=tasksAll().filter(function(x){return x.id===id})[0];if(!task||task.plan)return;
   if(ed.dataset.taskDel){if(confirm('Delete "'+task.title+'"?'))post('/api/delete-task',{taskId:id},true).then(load).catch(function(){toast('Offline — queued')});}
   else{showEditTask(task)}
   return;}
 var b=e.target.closest&&e.target.closest('[data-task-op]');if(!b||b.disabled)return;b.disabled=true;
 e.stopPropagation();e.preventDefault();
 var t=tasksAll().filter(function(x){return x.id===b.dataset.id})[0];if(t)taskOp(b.dataset.taskOp,t);
},true);

function renderCodingCareer(){
 var tk=today(),coding=tasksAll().filter(function(t){return/coding|github|leetcode|web dev|smart campus/i.test((t.category||'')+' '+t.title)});
 var open=coding.filter(function(t){return !logs().some(function(l){return l.taskId===t.id&&l.status==='done'&&l.date===tk})});
 setText('codingRotation',open.length?open[0].title:'no open coding task');
 setText('codingTitle',open.length?open[0].title:'Coding');
 setText('codingTag',open.length?'Open':'—');
 setText('codingText',open.length?'Next from your real task list. Tap focus below, or open GitHub/LeetCode.':'No open coding task on your laptop list.');
 var weekMin=0;for(var i=0;i<7;i++)weekMin+=actMin(addDays(tk,-i),/coding|github|vs code|leetcode/i);
 setText('codingGoal',fmtMin(weekMin)+' this week');setMeter('codingMeter',Math.min(100,weekMin/360*100));
 var gh=coding.filter(function(t){return/github/i.test(t.title)})[0];
 var ghDone=gh&&logs().some(function(l){return l.taskId===gh.id&&l.status==='done'&&l.date>=addDays(tk,-6)});
 setText('githubSub',gh?(ghDone?'Done this week':'Open this week — tap to open GitHub'):'No GitHub task in your list');
 setText('githubTag',gh?(ghDone?'Done':'Open'):'—');
 var gc=document.getElementById('githubCheck');if(gc)gc.textContent=ghDone?'✓':'';
 var lc=coding.filter(function(t){return/leetcode/i.test(t.title)})[0];
 var lcDone=lc&&logs().some(function(l){return l.taskId===lc.id&&l.status==='done'&&l.date===tk});
 setText('leetcodeSub',lc?(lcDone?'Done today':'Open LeetCode'):'Open LeetCode');
 var lcc=document.getElementById('leetcodeCheck');if(lcc)lcc.textContent=lcDone?'✓':'';
 // career
 var liMin=actMin(tk,/linkedin/i);if(phone&&phone.useful){var u=phone.useful.filter(function(x){return x.label==='LinkedIn'})[0];if(u)liMin+=u.minutes||0}
 var xp=logs().filter(function(l){return l.date===tk&&l.status==='done'&&/linkedin|career/i.test((l.category||'')+' '+(l.title||''))}).reduce(function(n,l){return n+(l.points||0)},0);
 setText('linkedinTag',xp?('+'+xp+' XP today'):'—');
 setText('linkedinText',liMin?'You spent '+fmtMin(liMin)+' on LinkedIn today (real tracking).':'No LinkedIn time tracked yet today. One useful visit counts.');
 var course=tasksAll().filter(function(t){return/coursera|course/i.test((t.category||'')+' '+t.title)})[0];
 var courseDone=course&&logs().some(function(l){return l.taskId===course.id&&l.status==='done'&&l.date===tk});
 var cDay=Math.max(1,Math.min(182,Math.floor((new Date(tk)-new Date('2026-12-18'))/86400000)+1));
 var cPhase=tk<'2027-03-01'?'Machine Learning Specialization (Andrew Ng)':tk<'2027-04-01'?'Generative AI with LLMs + RAG project':tk<'2027-06-01'?'Deep Learning Specialization 1–3':'Portfolio: certificates + 3 projects';
 setText('courseraTag','Day '+cDay+' / 182 · ends 18 Jun 2027');
 setText('courseraText',cPhase+' · 1 hour today, 7 hours/week target. '+(courseDone?'Done today ✓':'Session open.'));
 setText('courseraPct',courseDone?'Done today':'Open today');setMeter('courseraMeter',courseDone?100:Math.round(cDay/182*100));
 var ct=document.getElementById('careerTask');
 if(ct && !document.getElementById('setupPlanCard')){
   var months=[['Dec 2026','ML C1 supervised · Smart Campus ML data+baseline · Post: Day 1'],['Jan 2027','ML C2 neural nets/trees · Room recommendation v1 · demo post'],['Feb 2027','ML C3 finish · certificate · Smart Campus ML v1.0'],['Mar 2027','GenAI with LLMs · RAG notes app · RAG demo post'],['Apr 2027','DL 1–2 · classifier v1 · backprop post'],['May 2027','DL 3 · classifier deployed · certificate post'],['Jun 2027','Portfolio: 3 projects, pinned repos, internship applications · ends 18 Jun']];
   var ym=tk.slice(0,7);
   ct.insertAdjacentHTML('beforebegin','<div class="card" id="setupPlanCard"><div class="head"><h3>6-Month Setup Plan</h3><span class="tag">Day '+cDay+'/182</span></div>'+
   '<p class="sub">18 Dec 2026 → 18 Jun 2027 · ~7 hours/week: 5×1h Coursera + 1h project/GitHub + 1h LinkedIn. Weekly GitHub push + README, weekly LinkedIn post, monthly project milestone.</p>'+
   months.map(function(m){return '<div class="limit">'+m[0]+' <span>'+m[1]+'</span></div>'}).join('')+'</div>');
 }
 if(ct){var urgent=tasksAll().filter(function(t){return(t.due||t.dueDate)&&((t.due||t.dueDate)>=tk)}).sort(function(a,b){return (a.due||a.dueDate)<(b.due||b.dueDate)?-1:1})[0];
  ct.innerHTML=urgent?'<button class="row" data-go="daily"><span class="check"></span><span class="tasktext"><span class="rt">'+esc(urgent.title)+'</span><div class="rs">Due '+esc(urgent.due||urgent.dueDate)+'</div></span><span class="tag hot">Urgent</span></button>':'';}
}
function renderReviews(){
 var tk=today(),weekLogs=logs().filter(function(l){return l.date>addDays(tk,-7)&&l.date<=tk&&l.status==='done'});
 var expected=dailyTasks().length*7,doneWeek=weekLogs.length;
 var pct=expected?Math.round(Math.min(1,doneWeek/expected)*100):0;
 setText('reviewGrade',expected?(pct>=90?'Grade A':pct>=75?'Grade B':pct>=55?'Grade C':pct>=35?'Grade D':'Grade E'):'—');
 setText('reviewTasks',expected?doneWeek+' / '+expected:'—');setMeter('reviewTasksMeter',pct);
 var gDays=0;for(var i=0;i<7;i++){var k=addDays(tk,-i);
  if(logs().some(function(l){return l.date===k&&l.status==='done'&&/german/i.test((l.category||'')+' '+(l.title||''))})||actMin(k,/german|duolingo/i)>=10)gDays++}
 setText('reviewGerman',gDays+' / 7');setMeter('reviewGermanMeter',gDays/7*100);
 var wasteNow=0,wastePrev=0;for(var j=0;j<7;j++){wasteNow+=actMin(addDays(tk,-j),null,'waste');wastePrev+=actMin(addDays(tk,-j-7),null,'waste')}
 ((S&&S.phoneActivity)||[]).forEach(function(p){if(p.date>addDays(tk,-7))wasteNow+=p.wasteMinutes||0;else if(p.date>addDays(tk,-14))wastePrev+=p.wasteMinutes||0});
 if(wastePrev>0){var ch=Math.round((wasteNow-wastePrev)/wastePrev*100);
  setText('reviewWaste',(ch<=0?'▼ ':'▲ ')+Math.abs(ch)+'%');setMeter('reviewWasteMeter',Math.min(100,wasteNow/Math.max(1,wastePrev)*50));
 }else{setText('reviewWaste',wasteNow?fmtMin(wasteNow)+' this week':'—');setMeter('reviewWasteMeter',wasteNow?50:0)}
 // honest insight from real hour pattern
 var hours=new Array(24).fill(0);logs().forEach(function(l){if(l.at&&l.status==='done'){var hh2=new Date(l.at).getHours();if(!isNaN(hh2))hours[hh2]++}});
 var bh=hours.indexOf(Math.max.apply(null,hours));
 setText('reviewInsight',hours[bh]?'You complete most tasks around '+bh+':00 ('+hours[bh]+' completions tracked). Protect that window for hard tasks.':'Not enough real activity yet for an honest insight.');
 var sun=new Date();sun.setDate(sun.getDate()+((7-sun.getDay())%7||7));
 setText('sundayBtn','Sunday report · '+sun.toLocaleDateString([],{day:'numeric',month:'short'}));
}
function renderSearchNotifs(deadlines){
 var items=[];
 tasksAll().slice(0,30).forEach(function(t){items.push({title:t.title,sub:(t.level||'daily')+(t.due?' · due '+t.due:''),go:'daily'})});
 [['German words','German','german'],['Coding rotation','Coding','coding'],['LinkedIn & Coursera','Career','career'],['App limits & focus lock','Phone','phone'],['Weekly report card','Reviews','reviews']]
 .forEach(function(x){items.push({title:x[0],sub:x[1],go:x[2]})});
 var sr=document.getElementById('searchResults');
 if(sr){sr.innerHTML=items.map(function(it){return '<button class="sheetitem" data-go="'+it.go+'"><span><b>'+esc(it.title)+'</b><small>'+esc(it.sub)+'</small></span></button>'}).join('');
  $all('#searchResults [data-go]').forEach(function(b){b.onclick=function(){if(typeof go==='function')go(b.dataset.go)}});}
 var notifs=[];
 (deadlines||[]).slice(0,3).forEach(function(x){notifs.push({t:x.t.title,s:'Due '+x.due,go:'daily'})});
 if(phone&&phone.budgets&&phone.usage){phone.budgets.forEach(function(b){
   var used=(phone.usage.apps||[]).filter(function(a){return a.package===b.package})[0];
   if(used&&b.minutes&&used.minutes>=b.minutes*0.8)notifs.push({t:b.label+' at '+fmtMin(used.minutes)+' of '+fmtMin(b.minutes),s:'Near your limit',go:'phone'})});}
 var nl=document.getElementById('notifList');
 if(nl)nl.innerHTML=notifs.length?notifs.map(function(n){return '<button class="sheetitem" data-go="'+n.go+'"><span><b>'+esc(n.t)+'</b><small>'+esc(n.s)+'</small></span><span class="chev">›</span></button>'}).join('')
  :'<p class="sub" style="padding:6px">No notifications yet.</p>';
 if(nl)$all('#notifList [data-go]').forEach(function(b){b.onclick=function(){if(typeof go==='function')go(b.dataset.go)}});
 var badge=document.getElementById('notifBadge');
 if(badge){badge.textContent=notifs.length;badge.style.display=notifs.length?'grid':'none'}
}
/* phone native status */
function wireNative(){
 try{phone=bridge&&bridge.getStatusJson?JSON.parse(bridge.getStatusJson()):null}catch(e){phone=null}
 if(!phone){setText('phoneScreen','—');return}
 var u=phone.usage||{};
 setText('phoneScreen',fmtMin(u.screenMinutes||0));
 var yest=((S&&S.phoneActivity)||[]).filter(function(p){return p.date===addDays(today(),-1)})[0];
 setText('phoneScreenSub',yest?(((u.screenMinutes||0)<=yest.screenMinutes?'▼ ':'▲ ')+fmtMin(Math.abs((u.screenMinutes||0)-yest.screenMinutes))+' vs yesterday'):'Tracking today');
 setText('phoneUnlocks',String(u.unlocks||0));setText('phoneUnlocksSub','Unlocks today');
 var ll=document.getElementById('limitsList');
 if(ll){ll.innerHTML=(phone.budgets||[]).map(function(b){
   var used=(u.apps||[]).filter(function(a){return a.package===b.package})[0];
   var mins=used?used.minutes:0,pct=b.minutes?Math.min(100,mins/b.minutes*100):0;
   return '<div class="limit">'+esc(b.label.replace(' (Shorts watch)',''))+' <span>'+fmtMin(mins)+' / '+fmtMin(b.minutes)+(b.installed?'':' · not installed')+'</span></div><div class="meter"><i style="width:'+pct+'%"></i></div>'}).join('')||'<p class="sub">No limits set.</p>'}
 var labels={usage:'Usage access',accessibility:'App tracking',notificationListener:'Notification counting',deviceAdmin:'Device admin',battery:'Battery unrestricted',overlay:'Focus blocker',exactAlarm:'Exact alarms',notifications:'Notifications'};
 var permHtml=phone.permissions?Object.keys(labels).map(function(k){
   var on=!!phone.permissions[k];
   return '<button class="limit permrow" data-perm="'+k+'" style="width:100%;padding:10px 0;text-align:left;min-height:44px">'+labels[k]+' <span style="color:'+(on?'#177245':'#b3401e')+'">'+(on?'On ✓':'Tap to allow')+'</span></button>'}).join(''):'';
 ['permList','settingsPermList'].forEach(function(id){var pl=document.getElementById(id);if(pl&&permHtml)pl.innerHTML=permHtml});
 $all('.permrow').forEach(function(r){r.onclick=function(){if(bridge&&bridge.grantPermission)bridge.grantPermission(r.dataset.perm)}});
 setText('setConnSub',online?'Connected to your laptop':'Offline — will sync automatically');
 var dark=document.querySelector('.screen').classList.contains('dark');
 setText('setThemeTag',dark?'On':'Off');
 if(phone.lock&&phone.lock.active)setText('lockBtn','Locked · '+fmtMin(phone.lock.minutesLeft)+' left · unlock on laptop');
 if(S)apply();
}
/* actions */
function openUrl(url){if(bridge&&bridge.openExternal)bridge.openExternal(url);else window.open(url,'_blank')}
function openApp(pkg,url){if(bridge&&bridge.openApp)bridge.openApp(pkg,url);else openUrl(url)}
var list=document.getElementById('taskList');
if(list)list.addEventListener('click',function(e){
 // Capture phase: artifact row onclick re-renders and detaches the row,
 // so read the index/state before that happens.
 var row=e.target.closest&&e.target.closest('.row');if(!row)return;
 var idx=Array.prototype.indexOf.call(list.querySelectorAll('.row'),row),t=realTasks[idx];if(!t)return;
 var nowDone=!t.done;
 post(nowDone?'/api/complete':'/api/undo',{taskId:t.id,title:t.title,opId:'phone-row-'+t.id+'-'+Date.now(),via:'phone'},true)
  .then(function(){t.done=nowDone;load()}).catch(function(){if(typeof toast==='function')toast('Offline — will sync automatically')});
},true);
/* quick add: real input sheet (WebView prompt is unreliable) */
var qa=document.getElementById('quickAdd');
if(qa)qa.addEventListener('click',function(e){e.stopImmediatePropagation();e.preventDefault();showQuickAdd()},true);
function showQuickAdd(){
 var old=document.getElementById('qaSheet');if(old)old.remove();
 var sh=document.createElement('div');sh.className='sheet on';sh.id='qaSheet';
 sh.innerHTML='<div class="handle"></div><h3>Add your task</h3><div class="searchbox"><input id="qaInput" type="text" placeholder="Task title…" autocomplete="off" maxlength="90"></div>'+
 '<div style="display:flex;gap:8px;margin:10px 0"><select id="qaLevel" style="flex:1;padding:12px;border-radius:12px"><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select>'+
 '<input id="qaCat" placeholder="Category" maxlength="30" style="flex:1;padding:12px;border-radius:12px"></div>'+
 '<div class="searchbox"><input id="qaLink" type="url" placeholder="Link (optional) https://…" maxlength="300"></div>'+
 '<button class="cta" id="qaSave">Add task</button>';
 document.querySelector('.screen').appendChild(sh);
 var sc=document.getElementById('scrim');if(sc)sc.classList.add('on');
 var input=document.getElementById('qaInput');setTimeout(function(){input.focus()},80);
 function close(){sh.remove();if(sc)sc.classList.remove('on')}
 if(sc){if(!sc._origOnclick)sc._origOnclick=sc.onclick;sc.onclick=function(){close();if(sc._origOnclick)sc._origOnclick()}}
 function save(){var title=input.value.trim();if(!title){input.focus();return}
  if(realTasks.some(function(t){return t.title.toLowerCase()===title.toLowerCase()})){if(typeof toast==='function')toast('That task already exists');return}
  // immediate UI
  realTasks.push({id:'pending-'+Date.now(),title:title,done:false,t:{title:title,category:'Personal',priority:'Medium'}});
  if(typeof tasks!=='undefined'){tasks.push([title,'Personal','','Today',false]);doneBase=0;renderTasks()}
  var lvl=(document.getElementById('qaLevel')||{}).value||'daily';
  var cat=(document.getElementById('qaCat')||{}).value||'Personal';
  var lnk=(document.getElementById('qaLink')||{}).value||'';
  close();if(typeof toast==='function')toast('Added: '+title);
  post('/api/tasks',{title:title,level:lvl,category:cat,link:lnk},true).then(load)
   .catch(function(){if(typeof toast==='function')toast('Saved on phone — will sync to laptop')});}
 document.getElementById('qaSave').onclick=save;
 input.addEventListener('keydown',function(ev){if(ev.key==='Enter')save()});
}
function showEditTask(task){
 var old=document.getElementById('qaSheet');if(old)old.remove();
 var sh=document.createElement('div');sh.className='sheet on';sh.id='qaSheet';
 sh.innerHTML='<div class="handle"></div><h3>Edit task</h3><div class="searchbox"><input id="qaInput" type="text" maxlength="90" autocomplete="off"></div>'+
 '<button class="cta" id="qaSave">Save</button>';
 document.querySelector('.screen').appendChild(sh);
 var sc=document.getElementById('scrim');if(sc)sc.classList.add('on');
 var input=document.getElementById('qaInput');input.value=task.title;setTimeout(function(){input.focus();input.select()},80);
 function close(){sh.remove();if(sc)sc.classList.remove('on')}
 if(sc)sc.onclick=close;
 function save(){var title=input.value.trim();if(!title){input.focus();return}close();
  post('/api/edit-task',{taskId:task.id,title:title},true).then(load).catch(function(){if(typeof toast==='function')toast('Offline — queued, will sync')});}
 document.getElementById('qaSave').onclick=save;
 input.addEventListener('keydown',function(ev){if(ev.key==='Enter')save()});
}
/* german controls */
function speakGerman(){var w=gWords[gIdx],text=w[0]+'. '+w[2];
 if(bridge&&bridge.speak)bridge.speak(text,'de-DE');
 else try{var u=new SpeechSynthesisUtterance(text);u.lang='de-DE';u.rate=.85;speechSynthesis.cancel();speechSynthesis.speak(u)}catch(e){}}
var speakBtn=document.getElementById('speak');
if(speakBtn)speakBtn.addEventListener('click',function(e){e.stopImmediatePropagation();e.preventDefault();speakGerman()},true);
// next/prev/known buttons injected under speak
(function(){var page=$('[data-page="german"] .card');if(!page||document.getElementById('gNext'))return;
 var row=document.createElement('div');row.style.cssText='display:flex;gap:8px;margin-top:10px';
 row.innerHTML='<button class="cta soft" id="gPrev">← Prev</button><button class="cta soft" id="gKnown">I know this ✓</button><button class="cta soft" id="gNext">Next →</button>';
 page.appendChild(row);
 document.getElementById('gNext').onclick=function(){gIdx=(gIdx+1)%5;renderGerman()};
 document.getElementById('gPrev').onclick=function(){gIdx=(gIdx+4)%5;renderGerman()};
 document.getElementById('gKnown').onclick=function(){gKnown[gWords[gIdx][0]]=true;store('mb-german-known',JSON.stringify(gKnown));report('german-word','German word known: '+gWords[gIdx][0]);gIdx=(gIdx+1)%5;renderGerman()};
})();
var duo=document.getElementById('duolingoBtn');if(duo)duo.onclick=function(){openApp('com.duolingo','https://www.duolingo.com')};
var gc=document.getElementById('germanCourseBtn');if(gc)gc.onclick=function(){openApp('com.google.android.youtube','https://www.youtube.com/results?search_query=german+a1+course+9+hours')};
var li=document.getElementById('linkedinBtn');if(li)li.onclick=function(){openApp('com.linkedin.android','https://www.linkedin.com/feed/')};
var co=document.getElementById('courseraBtn');if(co)co.onclick=function(){openApp('org.coursera.android','https://www.coursera.org')};
var gh=document.getElementById('githubRow');if(gh)gh.onclick=function(){openApp('com.github.android','https://github.com/alithecoder-hue')};
var lc=document.getElementById('leetcodeRow');if(lc)lc.onclick=function(){openUrl('https://leetcode.com/problemset/')};
/* focus timer real */
var focusTimer=null,focusLeft=0;
var fb=document.getElementById('focusBtn');
if(fb&&!document.getElementById('focus50Btn')){var b50=document.createElement('button');b50.className='cta soft';b50.id='focus50Btn';b50.textContent='Start 50-min deep focus →';
 b50.onclick=function(){if(bridge&&bridge.adminAction)bridge.adminAction('focus-lock','50');toast('50-min focus: waste apps blocked, session auto-logs on finish')};
 fb.parentNode.insertBefore(b50,fb.nextSibling);}
if(fb)fb.onclick=function(){
 if(focusTimer){clearInterval(focusTimer);focusTimer=null;fb.textContent='Start 25-min focus →';return}
 focusLeft=25*60;fb.textContent='Focusing… 25:00 (tap to stop)';
 focusTimer=setInterval(function(){focusLeft--;
  fb.textContent='Focusing… '+Math.floor(focusLeft/60)+':'+String(focusLeft%60).padStart(2,'0')+' (tap to stop)';
  if(focusLeft<=0){clearInterval(focusTimer);focusTimer=null;fb.textContent='Start 25-min focus →';
   post('/api/focus',{minutes:25,kind:'focus'},true).then(load).catch(function(){});
   if(typeof toast==='function')toast('Focus complete — 25 minutes logged')}},1000);
};
/* lock */
var lockBtn=document.getElementById('lockBtn');
if(lockBtn)lockBtn.addEventListener('click',function(e){e.stopImmediatePropagation();e.preventDefault();
 if(phone&&phone.lock&&phone.lock.active){if(typeof toast==='function')toast('Locked — unlock code is on your laptop');return}
 if(bridge&&bridge.startPhoneLock){if(window.confirm('Lock phone for 25 minutes? Unlock code will show only on your laptop. Emergency calls always work.'))bridge.startPhoneLock(25)}
 else if(typeof toast==='function')toast('Focus lock is available in the phone app')},true);
var setThemeRow=document.getElementById('setThemeRow');
if(setThemeRow)setThemeRow.onclick=function(){var tb=document.getElementById('themeBtn');if(tb)tb.click();setTimeout(wireNative,50)};
var setConnRow=document.getElementById('setConnRow');
if(setConnRow)setConnRow.onclick=function(){if(bridge&&bridge.syncNow)bridge.syncNow();load();wireNative()};
/* connection self-test (Settings): reachable / sync / reporting */
(function(){var row=document.getElementById('setConnRow');if(!row||document.getElementById('connTest'))return;
 var box=document.createElement('div');box.id='connTest';box.style.cssText='margin-top:12px';
 box.innerHTML='<button class="cta" id="connTestBtn">Test connection</button>'+
  '<div id="connSteps" style="margin-top:10px"></div>'+
  '<p class="sub" id="connReason" style="margin-top:8px;line-height:1.55"></p>'+
  '<div class="searchbox" style="margin-top:10px"><input id="connHost" type="text" inputmode="decimal" placeholder="Laptop Tailscale address" autocomplete="off"></div>'+
  '<button class="cta soft" id="connSave">Save laptop address</button>'+
  '<p class="sub" style="margin-top:8px;line-height:1.55">Same Wi-Fi: laptop is found automatically. Pair once with the code in Markbook Settings on your laptop.</p>'+
  '<div class="searchbox" style="margin-top:10px"><input id="pairCode" type="text" placeholder="Pairing code from laptop" autocomplete="off" maxlength="12" style="text-transform:uppercase;letter-spacing:2px"></div>'+
  '<button class="cta" id="pairBtn">Pair phone</button>'+
  '<p class="sub" id="pairMsg" style="margin-top:8px;line-height:1.55"></p>';
 row.parentNode.insertBefore(box,row.nextSibling);
 var hostInput=document.getElementById('connHost');
 try{hostInput.value=(bridge&&bridge.getBaseUrl?bridge.getBaseUrl():'').replace(/^https?:\/\//,'').split(':')[0]}catch(e){}
 function step(label,state){var mark=state==='ok'?'✓':state==='bad'?'✕':'…';
  var color=state==='ok'?'#177245':state==='bad'?'#b3401e':'#8a86a3';
  return '<div class="limit">'+label+' <span style="color:'+color+';font-weight:700">'+mark+'</span></div>'}
 function render(res){
  document.getElementById('connSteps').innerHTML=
   step('Tailscale on this phone',res.tailscale?'ok':'bad')+
   step('Laptop reachable',res.reachable?'ok':'bad')+
   step('Sync working',res.sync?'ok':'bad')+
   step('Reporting working',res.reporting?'ok':'bad');
  document.getElementById('connReason').textContent=res.reason||
   'All good — phone and laptop are connected and reporting.';
  setConn(!!res.reachable);if(res.reachable)load();}
 window.__mbConnTest=function(json){try{render(JSON.parse(json))}catch(e){}};
 document.getElementById('connTestBtn').onclick=function(){
  document.getElementById('connSteps').innerHTML=step('Checking connection','wait');
  document.getElementById('connReason').textContent='';
  if(bridge&&bridge.testConnection)bridge.testConnection();
  else fetchT(base()+'/api/ping',{},6000).then(function(r){return r.json()})
   .then(function(){render({tailscale:true,reachable:true,sync:true,reporting:true,reason:''})})
   .catch(function(){render({tailscale:false,reachable:false,sync:false,reporting:false,
     reason:'Laptop did not answer. Open Markbook on the laptop and switch Tailscale on in both places.'})});};
 window.__mbPairResult=function(json){try{var r=JSON.parse(json);
   document.getElementById('pairMsg').textContent=r.message;
   if(r.ok){load();document.getElementById('connTestBtn').click()}}catch(e){}};
 document.getElementById('pairBtn').onclick=function(){
  var code=document.getElementById('pairCode').value.trim();
  if(!code){document.getElementById('pairCode').focus();return}
  document.getElementById('pairMsg').textContent='Pairing…';
  if(bridge&&bridge.pairPhone)bridge.pairPhone(code);
  else document.getElementById('pairMsg').textContent='Pairing is available in the phone app.';};
 document.getElementById('connSave').onclick=function(){
  var host=hostInput.value.trim().replace(/^https?:\/\//,'').split('/')[0].split(':')[0];
  if(!host){hostInput.focus();return}
  if(bridge&&bridge.saveConnection)bridge.saveConnection(host,17321);
  if(typeof toast==='function')toast('Laptop address saved — testing…');
  setTimeout(function(){document.getElementById('connTestBtn').click()},600);};
})();
var setAppInfoRow=document.getElementById('setAppInfoRow');
if(setAppInfoRow)setAppInfoRow.onclick=function(){if(bridge&&bridge.grantPermission)bridge.grantPermission('appInfo')};
window.__markbookLockResult=function(ok,msg){if(typeof toast==='function')toast(msg||(ok?'Locked':'Lock failed'));wireNative()};
/* settings persist + theme */
function bindSwitch(id,key,fn){var el=document.getElementById(id);if(!el)return;
 var saved=readStore('mb-set-'+key);if(saved!=='')el.setAttribute('aria-checked',saved);
 el.addEventListener('click',function(){setTimeout(function(){var on=el.getAttribute('aria-checked')==='true';
  store('mb-set-'+key,String(on));if(fn)fn(on);report('settings',key+' '+(on?'on':'off'))},0)});}
(function(){var dark=readStore('mb-theme')==='dark';if(dark&&typeof setTheme==='function')setTheme(true);
 var tb=document.getElementById('themeBtn');if(tb)tb.addEventListener('click',function(){setTimeout(function(){
  store('mb-theme',document.querySelector('.screen').classList.contains('dark')?'dark':'light')},0)});
 var ts=document.getElementById('themeSwitch');if(ts)ts.addEventListener('click',function(){setTimeout(function(){
  store('mb-theme',document.querySelector('.screen').classList.contains('dark')?'dark':'light')},0)});})();
window.__markbookBack=function(){
 var qa2=document.getElementById('qaSheet');if(qa2){qa2.remove();var sc=document.getElementById('scrim');if(sc)sc.classList.remove('on');return true}
 var open=document.querySelector('.sheet.on');if(open&&typeof closeSheet==='function'){closeSheet();return true}
 var home=document.querySelector('[data-page="home"]');
 if(home&&!home.classList.contains('on')&&typeof go==='function'){go('home');return true}
 return false};
var sunBtn=document.getElementById('sundayBtn');
if(sunBtn)sunBtn.onclick=function(){if(typeof go==='function')go('reviews');if(typeof toast==='function')toast('Weekly report card — Sunday 8 PM full report')};
document.addEventListener('click',function(e){
 var g=e.target.closest&&e.target.closest('[data-go]');
 if(g&&g.dataset.go&&typeof go==='function'&&!g.onclick)go(g.dataset.go);
},false);
renderGerman();wireNative();load();
setInterval(load,60000);setInterval(wireNative,30000);
if(bridge&&bridge.syncNow){try{bridge.syncNow()}catch(e){}}
window.__markbookReal={apply:apply,load:load,words:WORDS,gWords:function(){return gWords},queue:function(){return queue}};
})();
