(function(){
  try{
    var h = location.hostname;
    if (h && h !== 'gangaya-money-lending.vercel.app' && h !== 'gangayafinance.vercel.app' && h !== 'gangayamoneylending.vercel.app' && h !== 'gangaya-finance.vercel.app' && h !== 'fffffffffff-one.vercel.app' && !/durgasravan21-5868s-projects\.vercel\.app$/.test(h) && h !== 'localhost' && h !== '127.0.0.1' && !/^192\.168\./.test(h)) {
      window.__G_MOVED = true;
      var p = location.pathname && location.pathname !== '/' ? '&from=' + encodeURIComponent(location.pathname) : '';
      var qs = location.search ? location.search + p : (p ? '?' + p.slice(1) : '');
      location.replace('/redirect.html' + qs + (location.hash || ''));
      return;
    }
    if (/^\/&v=/.test(location.pathname || '') && history && history.replaceState) {
      history.replaceState(null, '', '/' + (location.hash || ''));
    }
    var t = localStorage.g_th || 'dark';
    document.documentElement.dataset.theme = t;
  }catch(e){}
})();
try{
  if(localStorage.g_a11y==="large")document.documentElement.dataset.a11y="large";
  var isNativeApk=/GangayaFinanceApp/i.test(navigator.userAgent||'')||(document.referrer&&document.referrer.indexOf('android-app://')===0);
  if(localStorage.g_cache_ver!=="v60"){
    localStorage.removeItem("g_db");
    localStorage.removeItem("g_cache");
    if(!isNativeApk){
      localStorage.removeItem("g_u");
      localStorage.removeItem("g_ctok");
      localStorage.removeItem("g_cust_db");
    }
    localStorage.g_cache_ver="v60";
  }
}catch(e){}
