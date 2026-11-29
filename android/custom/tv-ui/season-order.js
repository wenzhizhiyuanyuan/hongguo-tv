(function () {
  'use strict';
  function number(text) {
    if (/^\d+$/.test(text)) return Number(text);
    var map = { '零':0,'〇':0,'一':1,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9 }, total = 0, digit = 0;
    for (var i=0;i<text.length;i++) { var c=text.charAt(i); if(c==='十'||c==='百') {total+=(digit||1)*(c==='十'?10:100);digit=0;} else if(map[c]!==undefined) digit=map[c]; else return 0; }
    return total+digit;
  }
  function parts(title) { var t=String(title||''), m=t.match(/第([0-9零〇一二两三四五六七八九十百]+)季(?:完结篇)?$/); return { name:m?t.slice(0,m.index).trim():t, season:m?number(m[1]):0 }; }
  function sort(items,query) {
    var q=parts(query), groups={};
    var list=(items||[]).map(function(item,i){var p=parts(item.title); if(groups[p.name]===undefined)groups[p.name]=i; return {item:item,index:i,p:p};});
    list.sort(function(a,b){
      var aq=q.season&&a.p.name===q.name&&a.p.season===q.season?0:1, bq=q.season&&b.p.name===q.name&&b.p.season===q.season?0:1;
      if(aq!==bq)return aq-bq;
      if(a.p.name===b.p.name && a.p.season && b.p.season)return a.p.season-b.p.season||a.index-b.index;
      return groups[a.p.name]-groups[b.p.name]||a.index-b.index;
    });return list.map(function(row){return row.item;});
  }
  window.HongguoCustomSeasonOrder={sort:sort};
}());
