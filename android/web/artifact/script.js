
/* 4 primary tabs + More sheet — real apps cap the bottom bar at five */
var sections=[
 ["home","Home",'<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/>'],
 ["daily","Daily",'<rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 12l3 3 5-6"/>'],
 ["german","German",'<path d="M4 5a2 2 0 012-2h13v16H6a2 2 0 00-2 2z"/><path d="M4 19a2 2 0 012-2h13"/>'],
 ["phone","Phone",'<rect x="7" y="2" width="10" height="20" rx="3"/><path d="M11 18h2"/>'],
 ["more","More",'<rect x="4" y="4" width="7" height="7" rx="2.2"/><rect x="13" y="4" width="7" height="7" rx="2.2"/><rect x="4" y="13" width="7" height="7" rx="2.2"/><rect x="13" y="13" width="7" height="7" rx="2.2"/>']
];
var moreIds=["coding","career","reviews","settings"];
var nav=document.getElementById('nav'),vp=document.getElementById('vp');
var scrim=document.getElementById('scrim');
function openSheet(id){
 document.querySelectorAll('.sheet').forEach(function(s){s.classList.toggle('on',s.id===id)});
 scrim.classList.add('on');
}
function closeSheet(){
 document.querySelectorAll('.sheet').forEach(function(s){s.classList.remove('on')});
 scrim.classList.remove('on');
 var l=document.getElementById('logoutLabel');if(l)l.textContent='Log out';
}
scrim.onclick=closeSheet;
var toastTimer;
function toast(msg){
 var t=document.getElementById('toast');t.textContent=msg;t.classList.add('on');
 clearTimeout(toastTimer);toastTimer=setTimeout(function(){t.classList.remove('on')},2400);
}
sections.forEach(function(s,i){
 var b=document.createElement('button');b.dataset.go=s[0];if(i===0)b.className='on';
 b.setAttribute('aria-label',s[1]);
 b.innerHTML='<span class="ind"><svg viewBox="0 0 24 24">'+s[2]+'</svg></span>'+s[1];
 b.onclick=function(){if(s[0]==='more')openSheet('sheet');else go(s[0])};
 nav.appendChild(b);
});
function go(id){
 closeSheet();
 document.querySelectorAll('.page').forEach(function(p){p.classList.toggle('on',p.dataset.page===id)});
 nav.querySelectorAll('button').forEach(function(b){
  b.classList.toggle('on',b.dataset.go===id||(b.dataset.go==='more'&&moreIds.indexOf(id)>-1));
 });
 document.querySelectorAll('.sheetitem').forEach(function(b){b.classList.toggle('on',b.dataset.go===id)});
 vp.scrollTop=0;
}
document.querySelectorAll('[data-go]').forEach(function(el){if(!el.closest('#nav'))el.addEventListener('click',function(){go(el.dataset.go)})});

/* top bar: profile, search, notifications, theme */
var screenEl=document.querySelector('.screen');
document.getElementById('avatarBtn').onclick=function(){openSheet('profileSheet')};
document.getElementById('settingsRow').onclick=function(){go('settings')};
document.getElementById('searchBtn').onclick=function(){
 openSheet('searchSheet');
 setTimeout(function(){document.getElementById('searchInput').focus()},380);
};
document.getElementById('notifBtn').onclick=function(){
 openSheet('notifSheet');
 var b=document.getElementById('notifBadge');if(b)b.style.display='none';
};
var moonPath='<path d="M20 14.5A8.5 8.5 0 119.5 4a7 7 0 0010.5 10.5z"/>';
var sunPath='<circle cx="12" cy="12" r="4"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.6 4.6l1.8 1.8M17.6 17.6l1.8 1.8M19.4 4.6l-1.8 1.8M6.4 17.6l-1.8 1.8"/>';
function setTheme(dark){
 screenEl.classList.toggle('dark',dark);
 document.getElementById('themeIcon').innerHTML=dark?sunPath:moonPath;
 document.getElementById('themeBtn').setAttribute('aria-pressed',dark?'true':'false');
 document.getElementById('themeSwitch').setAttribute('aria-checked',dark?'true':'false');
}
document.getElementById('themeBtn').onclick=function(){
 var dark=!screenEl.classList.contains('dark');setTheme(dark);
 toast(dark?'Dark theme on':'Light theme on');
};
document.querySelectorAll('.switch').forEach(function(sw){
 sw.onclick=function(){
  var on=sw.getAttribute('aria-checked')!=='true';
  sw.setAttribute('aria-checked',on?'true':'false');
  if(sw.id==='themeSwitch')setTheme(on);
 };
});
var searchInput=document.getElementById('searchInput');
searchInput.addEventListener('input',function(){
 var q=searchInput.value.trim().toLowerCase(),shown=0;
 document.querySelectorAll('#searchResults .sheetitem').forEach(function(item){
  var hit=!q||item.textContent.toLowerCase().indexOf(q)>-1;
  item.style.display=hit?'flex':'none';if(hit)shown++;
 });
 document.getElementById('noResult').style.display=shown?'none':'block';
});
var logoutArmed=false;
document.getElementById('logoutRow').onclick=function(){
 if(!logoutArmed){
  logoutArmed=true;
  document.getElementById('logoutLabel').textContent='Tap again to log out';
  setTimeout(function(){logoutArmed=false;document.getElementById('logoutLabel').textContent='Log out'},3000);
  return;
 }
 logoutArmed=false;closeSheet();
 document.getElementById('logoutScreen').classList.add('on');
};
document.getElementById('loginBtn').onclick=function(){
 document.getElementById('logoutScreen').classList.remove('on');
 toast('Welcome back, Ali');
};

/* charts are drawn by real.js from real logs/activity only */
var week=[];var wb=document.getElementById('weekBars');
function seed(n){return 0}
var heat=document.getElementById('heat');var hh=document.getElementById('hourHeat');
/* daily tasks (real tasks injected by real.js; empty until laptop sync) */

var tasks=[];
var list=document.getElementById('taskList'),doneBase=0;
function renderTasks(){
 list.innerHTML='';var done=doneBase;
 tasks.forEach(function(t,idx){
  if(t[4])done++;
  var b=document.createElement('button');b.className='row'+(t[4]?' done':'');
  b.innerHTML='<span class="check">'+(t[4]?'✓':'')+'</span><span class="tasktext"><span class="rt"></span><div class="rs"></div></span><span class="tag '+t[2]+'"></span>';b.querySelector('.rt').textContent=t[0];b.querySelector('.rs').textContent=t[1];b.querySelector('.tag').textContent=t[3];
  b.onclick=function(){tasks[idx][4]=!tasks[idx][4];renderTasks()};
  list.appendChild(b);
 });
 var pct=tasks.length?Math.round(done/tasks.length*100):0;
 document.getElementById('dailyPct').textContent=pct+'%';
 document.getElementById('dailyMeter').style.width=pct+'%';
 document.getElementById('dailySub').textContent=tasks.length?(done+' of '+tasks.length+' done — tap a task to complete it.'):'No daily tasks yet — connect your laptop or quick-add one.'; if(!tasks.length){var e=document.createElement('div');e.className='card';e.innerHTML='<p class="sub" style="margin:0">No tasks yet.</p>';list.appendChild(e)}
}
renderTasks();
document.getElementById('quickAdd').onclick=function(){toast('Connect your laptop to add a task')};
/* german */
document.getElementById('speak').onclick=function(){
 try{var u=new SpeechSynthesisUtterance('der Mut. Mut ist, weiterzumachen, wenn niemand zuschaut.');u.lang='de-DE';u.rate=.88;speechSynthesis.cancel();speechSynthesis.speak(u)}catch(e){}
};
document.querySelectorAll('#matchChips .chip').forEach(function(c){
 c.onclick=function(){
  document.querySelectorAll('#matchChips .chip').forEach(function(x){x.classList.remove('sel','right')});
  if(c.dataset.right){c.classList.add('right');document.getElementById('matchHint').textContent='Correct ✓'}
  else{c.classList.add('sel');document.getElementById('matchHint').textContent='Not quite — try again'}
 };
});
document.getElementById('lockBtn').onclick=function(){toast('Focus lock is available in the phone app')};
