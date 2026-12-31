'use strict';
// Compute the existing network layout off the browser UI thread.
importScripts('core.js?v=10.5.44','diagram.js?v=10.5.44');
self.onmessage=e=>{
  try{
    const routes=e.data?.routes;
    if(!Array.isArray(routes))throw Error('线路资料格式无效');
    const model=self.RouteDiagram.buildOverlayNetworkSchematic(routes,e.data?.topology);
    self.postMessage({ok:true,model});
  }catch(error){self.postMessage({ok:false,error:error?.message||String(error)})}
};

