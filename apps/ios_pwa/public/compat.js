(function(){
 // Presentation/compatibility routing only, never an authentication boundary.
 // iPadOS desktop mode identifies as Macintosh; a real Mac has no touch points.
 var ua=navigator.userAgent,ios=ua.match(/(?:CPU (?:iPhone )?OS|iPhone OS) (\d+)(?:[_.]\d+)*/),safari=ua.match(/Version\/(\d+)(?:\.\d+)*/);
 var mobileApple=/(?:iPhone|iPad|iPod)/.test(ua),desktopIpad=/Macintosh/.test(ua)&&navigator.maxTouchPoints>1;
 var version=mobileApple&&ios?Number(ios[1]):desktopIpad&&safari?Number(safari[1]):0;
 var supported=(mobileApple||desktopIpad)&&version>=18;
 var compatible=supported&&window.isSecureContext&&window.crypto&&window.crypto.subtle&&window.Worker&&navigator.locks&&typeof BigInt==='function';
 var launch=!!compatible&&(navigator.standalone===true||window.matchMedia('(display-mode: standalone)').matches);
 window.KaspireCompatible=!!compatible;
 window.KaspireWalletLaunch=launch;
 if(!launch){
  // A browser visit must not start pairing or leave a pairing secret in the address bar.
  if(typeof URL==='function'){
   var url=new URL(location.href);
   if(url.searchParams&&url.searchParams.has('uri')){
    url.searchParams.delete('uri');
    history.replaceState(null,'',url.pathname+url.search+url.hash);
   }
  }
  var show=function(){
   var root=document.getElementById('root');if(!root)return;
   document.documentElement.className+=' compat-only';
   var main=document.createElement('main'),content=document.createElement('section'),logo=document.createElement('img'),wordmark=document.createElement('img'),title=document.createElement('h1'),message=document.createElement('p'),downloads=document.createElement('p'),link=document.createElement('a');
   main.className='compat-screen';content.className='compat-content';main.setAttribute('aria-label',compatible?'Kaspire installation':'Kaspire device requirements');
   logo.className='compat-logo';logo.src='/assets/branding/kaspire_app_icon_v4.png';logo.alt='Kaspire logo';logo.width=144;logo.height=144;
   wordmark.className='compat-wordmark';wordmark.src='/assets/branding/kaspire_wordmark.png';wordmark.alt='Kaspire';wordmark.width=248;wordmark.height=51;
   content.appendChild(logo);content.appendChild(wordmark);content.appendChild(title);
   if(compatible){
    title.textContent='Install on iOS';
    var steps=document.createElement('ol');steps.className='install-steps';
    [
     'Open ios.kaspire.me in Safari and tap Share (the square with an up arrow). Depending on your toolbar, tap More (…) first.',
     'Choose “Add to Home Screen”. If it is missing, scroll down and tap “Edit Actions”.',
     'Keep “Open as Web App” enabled if shown, then tap “Add”.',
     'Open Kaspire from its new icon on your Home Screen.'
    ].forEach(function(text){var item=document.createElement('li');item.textContent=text;steps.appendChild(item);});
    link.className='compat-download';link.href='https://www.youtube.com/shorts/TWS_jPBGPqo';link.target='_blank';link.rel='noopener noreferrer';link.textContent='Watch the installation tutorial on YouTube';
    content.appendChild(steps);content.appendChild(link);
    main.appendChild(content);root.appendChild(main);return;
   }
   title.textContent='Kaspire for iOS';
   message.className='compat-message';message.textContent='This PWA is exclusively for mobile Apple devices: iPhone and iPad running iOS 18 / iPadOS 18 or later.';
   downloads.textContent='For the Android app and browser extension, visit the Kaspire website.';
   link.className='compat-download';link.href='https://kaspire.kaslab.space/#download';link.referrerPolicy='no-referrer';link.textContent='Android app & browser extension';
   content.appendChild(message);
   if(supported){var warning=document.createElement('p');warning.className='compat-warning';warning.textContent='Required secure browser features are unavailable. Open Kaspire in an up-to-date Safari browser with Web Crypto, Workers and Web Locks available. Your stored wallet data has not been changed.';content.appendChild(warning);}
   content.appendChild(downloads);content.appendChild(link);main.appendChild(content);
   while(root.firstChild)root.removeChild(root.firstChild);root.appendChild(main);
  };
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',show);else show();
 }
})();
