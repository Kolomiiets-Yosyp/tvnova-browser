(function(){
'use strict';
var S=TVN.load(); TVN.save(S);
var channels=[],category='All Channels',query='',selected=-1,toastTimer=0,attempt=0;
var hlsEngine=null,dashEngine=null,libraryLoads={},playback=null;
function el(id){return document.getElementById(id)}
function txt(id,value){el(id).textContent=value}
function showToast(message){var node=el('toast');node.textContent=message;node.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(function(){node.classList.remove('show')},3400)}
function time(){try{txt('timeNow',new Date().toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'}))}catch(e){txt('timeNow','TVNova')}}
time();setInterval(time,30000);
txt('deviceCode',S.deviceId);txt('settingsDeviceId',S.deviceId);
function htmlSafeImage(url){return /^https?:\/\//i.test(url||'')?url:''}
function groupIcon(group){var g=group.toLowerCase();if(g==='all channels')return '▦';if(g==='favorites')return '♡';if(/news|новини/.test(g))return '▤';if(/sport|спорт/.test(g))return '◉';if(/mov|film|кіно|фільм/.test(g))return '▣';if(/kid|child|дит/.test(g))return '☻';if(/music|муз/.test(g))return '♫';return '◈'}
function filtered(){return channels.filter(function(c){return (category==='All Channels'||category==='Favorites'&&S.favorites.indexOf(c.url)!==-1||category===c.group)&&(!query||c.name.toLowerCase().indexOf(query)!==-1||c.group.toLowerCase().indexOf(query)!==-1)})}
function categories(){var counts={};channels.forEach(function(c){counts[c.group]=(counts[c.group]||0)+1});return ['All Channels','Favorites'].concat(Object.keys(counts).sort())}
function drawCategory(){var nav=el('categoryNav');nav.innerHTML='';categories().forEach(function(g){var b=document.createElement('button');b.type='button';b.className='cat-item'+(g===category?' is-active':'');var icon=document.createElement('span');icon.className='cat-icon';icon.textContent=groupIcon(g);var label=document.createElement('span');label.textContent=g;b.append(icon,label);b.addEventListener('click',function(){category=g;drawCategory();drawChannels()});nav.appendChild(b)})}
function loadLibrary(url,globalName){
 if(window[globalName])return Promise.resolve(window[globalName]);
 if(libraryLoads[globalName])return libraryLoads[globalName];
 libraryLoads[globalName]=new Promise(function(resolve,reject){
  var script=document.createElement('script');script.src=url;script.async=true;
  script.onload=function(){window[globalName]?resolve(window[globalName]):reject(Error('Player library not available'))};
  script.onerror=function(){delete libraryLoads[globalName];reject(Error('Could not download playback library. Check network connection.'))};
  document.head.appendChild(script);
 });return libraryLoads[globalName];
}
function stopStream(){
 if(playback&&playback.probe)playback.probe.abort();
 playback=null;
 if(hlsEngine){hlsEngine.destroy();hlsEngine=null}
 if(dashEngine){dashEngine.reset();dashEngine=null}
 var v=el('videoPlayer');v.pause();v.removeAttribute('src');v.load();
}
function isCurrent(stream){return playback===stream&&stream.token===attempt}
function failStream(stream,message){
 if(!isCurrent(stream)||stream.failed)return;
 stream.failed=true;txt('playbackStatus',message);showToast(message);
}
function playVideo(video,stream){
 var mode=stream.mode,promise=video.play();
 if(promise&&typeof promise.catch==='function')promise.catch(function(error){
  if(!isCurrent(stream)||stream.mode!==mode||stream.failed||video.error||!error)return;
  if(error.name==='NotAllowedError')txt('playbackStatus','Press Play to start playback.');
 });
}
function streamFormat(url){
 if(/\.m3u8(?:[?#]|$)|[?&](?:output|format|type)=(?:m3u8|hls)(?:[&#]|$)/i.test(url))return 'hls';
 if(/\.mpd(?:[?#]|$)|[?&](?:output|format|type)=(?:mpd|dash)(?:[&#]|$)/i.test(url))return 'dash';
 return '';
}
function describeHlsRequest(data){
 var detail=data.details||'';
 var part=/^manifest/i.test(detail)?'main playlist':
  /^(level|audioTrack|subtitleTrack)/i.test(detail)?'track playlist':
  /^frag/i.test(detail)?'media segment':/^key/i.test(detail)?'media key':'stream resource';
 var status=Number(data.response&&data.response.code);
 if(status>=400&&status<=599)return 'HLS '+part+' returned HTTP '+status+'.';
 if(/timeout/i.test(detail))return 'The HLS '+part+' request timed out.';
 return 'Could not load the HLS '+part+'. No HTTP error status was available.';
}
function startEngine(stream,format){
 var video=el('videoPlayer');
 stream.mode=format;
 if(format==='hls')stream.hlsTried=true;
 if(format==='hls'){
  loadLibrary('https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js','Hls').then(function(Hls){
   if(!isCurrent(stream)||stream.failed)return;
   if(!Hls.isSupported()){failStream(stream,'This browser does not support HLS playback for this stream.');return}
   hlsEngine=new Hls({enableWorker:true,maxBufferLength:30});
   hlsEngine.on(Hls.Events.ERROR,function(event,data){
    if(!isCurrent(stream)||!data||!data.fatal)return;
    var status=Number(data.response&&data.response.code);
    if(status>=400&&status<=599)failStream(stream,describeHlsRequest(data));
    else if(data.type===Hls.ErrorTypes.NETWORK_ERROR){
     stream.hlsFailure=describeHlsRequest(data);
     if(!stream.nativeTried){
      hlsEngine.destroy();hlsEngine=null;
      stream.mode='native';stream.nativeTried=true;
      txt('playbackStatus','Trying the TV video player…');
      video.src=stream.url;playVideo(video,stream);
     }else failStream(stream,stream.hlsFailure);
    }
    else failStream(stream,'HLS playback failed. The stream may use an unsupported codec or contain invalid media.');
   });
   hlsEngine.on(Hls.Events.MANIFEST_PARSED,function(){if(isCurrent(stream)&&!stream.failed)playVideo(video,stream)});
   hlsEngine.loadSource(stream.url);hlsEngine.attachMedia(video);
  }).catch(function(){failStream(stream,'Could not load the HLS player. Check your connection and retry the channel.')});
 }else{
  loadLibrary('https://cdn.jsdelivr.net/npm/dashjs@4/dist/dash.all.min.js','dashjs').then(function(dashjs){
   if(!isCurrent(stream)||stream.failed)return;
   if(typeof MediaSource==='undefined'){failStream(stream,'This browser does not support the Media Source Extensions required for DASH.');return}
   dashEngine=dashjs.MediaPlayer().create();
   dashEngine.on(dashjs.MediaPlayer.events.ERROR,function(){failStream(stream,'Could not play the DASH stream. Check the source, browser access (CORS) and codec.')});
   dashEngine.initialize(video,stream.url,true);
  }).catch(function(){failStream(stream,'Could not load the DASH player. Check your connection and retry the channel.')});
 }
}
function probeStream(stream,fallback){
 stream.mode='probe';
 var controller=typeof AbortController==='function'?new AbortController():null;
 stream.probe=controller;
 var timer=setTimeout(function(){
  if(controller)controller.abort();
  failStream(stream,fallback);
 },5000);
 fetch(stream.url,controller?{signal:controller.signal}:{}).then(function(response){
  if(response.body&&response.body.cancel)response.body.cancel().catch(function(){});
  if(!isCurrent(stream)||stream.failed)return;
  if(!response.ok){failStream(stream,'The stream server returned HTTP '+response.status+'. Check the source or refresh your playlist.');return}
  var type=response.headers.get('Content-Type')||'';
  var format=streamFormat(response.url);
  if(/mpegurl/i.test(type))format='hls';
  else if(/application\/dash\+xml/i.test(type))format='dash';
  if(format)startEngine(stream,format);
  else failStream(stream,fallback);
 },function(){
  failStream(stream,fallback);
 }).then(function(){clearTimeout(timer);stream.probe=null});
}
function relayAddress(url,kind){
 var base=S.relayUrl;
 return fetch(base+'/open',{
  method:'POST',headers:{Authorization:'Bearer '+S.relayKey,'Content-Type':'application/json'},
  body:JSON.stringify({url:url,kind:kind}),credentials:'omit',redirect:'error'
 }).then(function(response){
  if(response.status===401)throw Error('Check the relay key in Settings.');
  if(response.status===403)throw Error('Add the stream provider to STREAM_ORIGINS on your relay.');
  if(!response.ok)throw Error('Relay returned HTTP '+response.status+'.');
  return response.json();
 }).then(function(data){
  if(!data||!/^\/media\/[A-Za-z0-9_-]+$/.test(data.path))throw Error('Invalid relay response.');
  return base+data.path;
 });
}
function useRelay(url){
 return S.relayUrl&&S.relayKey&&/^http:\/\//i.test(url);
}
function connectVideo(stream){
 var video=el('videoPlayer');
 stream.mode='native';
 if(stream.format==='dash'||stream.format==='hls'&&!video.canPlayType('application/vnd.apple.mpegurl')){
  startEngine(stream,stream.format);return;
 }
 stream.nativeTried=true;
 video.src=stream.url;playVideo(video,stream);
}
function startStream(channel,token){
 var relayed=useRelay(channel.url)&&streamFormat(channel.url)!=='dash';
 var url=channel.url;
 var stream={url:url,token:token,mode:'native',format:streamFormat(url),failed:false,probe:null};
 playback=stream;
 txt('playbackStatus','Connecting to '+channel.name+'…');
 if(relayed){
  stream.mode='relay';
  txt('playbackStatus','Connecting through your relay…');
  relayAddress(channel.url,'media').then(function(address){
   if(!isCurrent(stream))return;
   stream.url=address;connectVideo(stream);
  }).catch(function(error){failStream(stream,'Could not connect through your relay. '+error.message)});
 }else connectVideo(stream);
}
function onVideoError(){
 var stream=playback,error=this.error;
 if(!stream||!error||stream.failed||(stream.mode==='probe'||stream.mode==='relay')||error.code===1)return;
 if(stream.mode==='native'&&stream.format==='hls'&&!stream.hlsTried&&typeof MediaSource!=='undefined'){
  stream.mode='hls';this.removeAttribute('src');this.load();
  txt('playbackStatus','Retrying with the HLS player…');
  startEngine(stream,'hls');return;
 }
 var reason=error.code===3?'Cannot decode this stream. The browser may not support its codec.':
  error.code===2?'Could not load the stream. Check the source, network and browser access (CORS).':
  'This browser could not open the stream. The URL, format or codec may be unsupported.';
 if(stream.mode==='native'&&!stream.format&&(error.code===2||error.code===4)&&typeof fetch==='function'){
  probeStream(stream,reason);return;
 }
 failStream(stream,stream.hlsFailure||reason);
}
function channelClick(channel,button){
  var idx=channels.indexOf(channel);if(idx<0)return;selected=idx;S.lastChannel=channel.url;TVN.save(S);
  txt('playingTitle',channel.name);txt('playingGroup',channel.group);el('favoriteCurrent').hidden=false;refreshFavorite();
  var previous=el('channelList').querySelector('.selected');
  if(previous)previous.classList.remove('selected');
  button.classList.add('selected');
  attempt++;var token=attempt;
  stopStream();el('videoEmpty').hidden=true;el('videoEmpty').style.display='none';
  startStream(channel,token);
}
function refreshFavorite(){if(selected<0)return;var included=S.favorites.indexOf(channels[selected].url)!==-1;el('favoriteCurrent').textContent=(included?'♥':'♡')+'  '+(included?'Favorited':'Favorite')}
function drawChannels(){
  var list=el('channelList'),items=filtered();list.innerHTML='';txt('categoryHeading',category);txt('channelCount',items.length+' channels');
  if(!items.length){var note=document.createElement('p');note.textContent='No channels found';note.style.cssText='color:#849b90;padding:18px';list.appendChild(note);return}
  items.forEach(function(c,ix){
    var b=document.createElement('button');b.className='channel-item'+(c===channels[selected]?' selected':'');b.type='button';b.title=c.name;
    var number=document.createElement('span');number.className='ch-number';number.textContent=('00'+(ix+1)).slice(-3);
    var logo=document.createElement('span');if(htmlSafeImage(c.logo)){var im=document.createElement('img');im.className='ch-logo';im.src=c.logo;im.loading='lazy';im.onerror=function(){im.replaceWith(Object.assign(document.createElement('span'),{className:'ch-logo ch-no-logo',textContent:'▶'}))};logo.appendChild(im)}else{logo.className='ch-logo ch-no-logo';logo.textContent='▶'}
    var info=document.createElement('span');info.className='ch-info';var name=document.createElement('b'),desc=document.createElement('small');name.textContent=c.name;desc.textContent=c.group;info.append(name,desc);
    var star=document.createElement('span');star.className='ch-star';star.textContent=S.favorites.indexOf(c.url)!==-1?'★':'';
    b.append(number,logo,info,star);b.addEventListener('click',function(){channelClick(c,b)});list.appendChild(b)
  });
}
function updateUI(){
  channels=TVN.parseM3U(S.m3u);txt('settingsCount',channels.length);
  var has=channels.length>0;el('watchLayout').hidden=!has;el('emptyLayout').hidden=has;
  txt('playlistInfo',channels.length+' channels saved locally');
  if(has){drawCategory();if(selected===-1&&S.lastChannel){var idx=channels.findIndex(function(c){return c.url===S.lastChannel});if(idx>=0){selected=idx;txt('playingTitle',channels[idx].name);txt('playingGroup',channels[idx].group);el('favoriteCurrent').hidden=false;refreshFavorite()}}drawChannels()}
}
function closeModal(){el('settingsModal').hidden=true}
function saveRelay(){
 var address=el('relayUrl').value.trim(),key=el('relayKey').value.trim();
 try{
  if(address||key){
   var url=new URL(address);
   if(url.protocol!=='https:'||url.href!==url.origin+'/'||!key)throw Error();
   address=url.origin;
  }
 }catch(e){txt('relayMessage','Enter an HTTPS origin and relay key, or clear both fields to disconnect.');return}
 var oldUrl=S.relayUrl,oldKey=S.relayKey;
 S.relayUrl=address;S.relayKey=key;
 if(!TVN.save(S)){S.relayUrl=oldUrl;S.relayKey=oldKey;txt('relayMessage','Cannot save relay settings on this TV.');return}
 txt('relayMessage',address?'Saved. Select an HTTP channel to start playback.':'Relay disconnected.');
}
el('saveRelay').addEventListener('click',saveRelay);
function openModal(){el('relayUrl').value=S.relayUrl||'';el('relayKey').value=S.relayKey||'';txt('relayMessage','');el('settingsModal').hidden=false;txt('settingsDeviceId',S.deviceId);txt('settingsCount',channels.length);el('playlistUrl').value=S.url||'';txt('importMessage','')}
function importText(text){
 if(text.length>2500000)throw Error('File exceeds 2.5 MB prototype storage limit.');
 var parsed=TVN.parseM3U(text);if(!parsed.length)throw Error('No HTTP(S) channels were found in this file.');
 S.m3u=text;S.url='';S.lastChannel='';selected=-1;if(!TVN.save(S))throw Error('Cannot store playlist on this device.');
 updateUI();closeModal();showToast('Imported '+parsed.length+' channels. Saved locally.')
}
function importCfg(text){
 var config=JSON.parse(text);TVN.validateConfig(config,S.deviceId);
 if(!config.m3u&&!config.m3uUrl)throw Error('Config has neither M3U data nor URL.');
 S.epgUrl=config.epgUrl||'';
 if(config.m3u){importText(config.m3u)}else{loadFromUrl(config.m3uUrl)}
}
function loadFromUrl(url){
 if(!/^https?:\/\//i.test(url||'')){txt('importMessage','Use a valid http:// or https:// URL.');return}
 txt('importMessage','Fetching playlist (the server must permit TV/browser access)…');
 var address=useRelay(url)?relayAddress(url,'playlist'):Promise.resolve(url);
 address.then(function(path){return fetch(path,{cache:'no-store'})}).then(function(r){if(!r.ok)throw Error('HTTP '+r.status);return r.text()}).then(function(text){importText(text);S.url=url;TVN.save(S)}).catch(function(err){txt('importMessage','Could not fetch URL: '+err.message+' (CORS/network limitations may apply).')})
}
function readFile(input,cb){var file=input.files&&input.files[0];input.value='';if(!file)return;var fr=new FileReader();fr.onload=function(){try{cb(String(fr.result))}catch(err){txt('importMessage',err.message);showToast(err.message)}};fr.onerror=function(){txt('importMessage','Unable to read file')};fr.readAsText(file,'UTF-8')}
el('settingsButton').addEventListener('click',openModal);el('manageButton').addEventListener('click',openModal);el('emptyImport').addEventListener('click',openModal);el('emptyAbout').addEventListener('click',function(){showToast('Import M3U in Settings. Remote sync will be built later.')});el('closeSettings').addEventListener('click',closeModal);el('settingsModal').addEventListener('click',function(e){if(e.target===el('settingsModal'))closeModal()});
el('importM3u').addEventListener('click',function(){el('playlistFile').click()});el('importConfig').addEventListener('click',function(){el('configFile').click()});el('playlistFile').addEventListener('change',function(){readFile(this,importText)});el('configFile').addEventListener('change',function(){readFile(this,importCfg)});el('saveUrl').addEventListener('click',function(){loadFromUrl(el('playlistUrl').value.trim())});
el('clearData').addEventListener('click',function(){if(!confirm('Clear all channels and favorites from this TV? Device ID will remain.'))return;S.m3u='';S.url='';S.epgUrl='';S.favorites=[];S.lastChannel='';TVN.save(S);selected=-1;attempt++;stopStream();updateUI();closeModal();showToast('Channels cleared')});
el('channelSearch').addEventListener('input',function(){query=this.value.trim().toLowerCase();drawChannels()});
el('favoriteCurrent').addEventListener('click',function(){if(selected<0)return;var url=channels[selected].url,index=S.favorites.indexOf(url);if(index>=0)S.favorites.splice(index,1);else S.favorites.push(url);TVN.save(S);refreshFavorite();drawCategory();drawChannels()});
el('fullScreen').addEventListener('click',function(){var v=el('videoPlayer');if(v.webkitEnterFullscreen){v.webkitEnterFullscreen()}else if(v.requestFullscreen){v.requestFullscreen()}else{showToast('Full screen is not available here.')}});
el('videoPlayer').addEventListener('playing',function(){
 if(!playback)return;
 playback.failed=false;txt('playbackStatus','Playing · Stream connection established');
});el('videoPlayer').addEventListener('waiting',function(){
 if(playback&&!playback.failed&&playback.mode!=='probe')txt('playbackStatus','Buffering…');
});el('videoPlayer').addEventListener('error',onVideoError);
window.addEventListener('keydown',function(e){
 if(!el('settingsModal').hidden){if(e.key==='Escape'||e.key==='Backspace'&&e.target.tagName!=='INPUT'){e.preventDefault();closeModal()}return}
 if(e.key==='Escape'||e.key==='Backspace'||e.key==='BrowserBack'){e.preventDefault();if(channels.length)openModal();return}
 if(document.activeElement===el('channelSearch')||document.activeElement===el('playlistUrl'))return;
 if(e.key==='ArrowDown'||e.key==='ArrowUp'){
   if(!channels.length)return;var visible=filtered();if(!visible.length)return;e.preventDefault();var at=selected<0?-1:visible.indexOf(channels[selected]);var next=e.key==='ArrowDown'?Math.min(at+1,visible.length-1):Math.max(at-1,0);if(next<0)next=0;var buttons=el('channelList').querySelectorAll('.channel-item');if(buttons[next]){buttons[next].focus();buttons[next].scrollIntoView({block:'nearest'})}
 }else if((e.key==='Enter'||e.key===' ')){var focus=document.activeElement;if(focus&&focus.classList&&focus.classList.contains('channel-item'))focus.click()}
});
updateUI();
})();
