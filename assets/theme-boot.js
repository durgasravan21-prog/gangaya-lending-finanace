(function(){
  try{
    var h = location.hostname;
    if (h && h !== 'gangaya-money-lending.vercel.app' && h !== 'localhost' && h !== '127.0.0.1' && !/^192\.168\./.test(h)) {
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
  if(localStorage.g_cache_ver!=="v34"){
    localStorage.removeItem("g_db");
    localStorage.removeItem("g_cache");
    localStorage.g_cache_ver="v34";
  }
}catch(e){}
