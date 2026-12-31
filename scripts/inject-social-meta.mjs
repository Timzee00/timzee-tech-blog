// Build-time social cards for *section* links. Content-specific /...?id= links
// receive server-rendered OG values from the crawler-only Edge Function.
export const BRAND_IMAGE="https://timzee-tech-blog.pages.dev/assets/brand/blipmood-social-card.png";
const esc=s=>String(s||"").replace(/&/g,"&amp;").replace(/"/g,"&quot;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
// Only public, indexable landing pages should receive a new canonical. Do not
// force canonical links onto private screens or noindex routes such as For You.
const PUBLIC_INDEXABLE=new Set(["index.html","discussion.html","spaces.html","videos.html",
 "novels.html","marketplace.html","stories.html","announcements.html",
 "content-policy.html","ads.html","newsletter.html","contact.html",
 "support.html","terms.html","privacy.html","cookies.html","accessibility.html",
 "download.html","hashtags.html","launches.html","refund-policy.html"]);
const KEYWORDS={
 "index.html":"Blipmood, social community, reels, stories, creators, discussions, marketplace, Nigeria",
 "discussion.html":"Blipmood communities, forums, discussions, tech community Nigeria",
 "spaces.html":"Blipmood live spaces, live audio, tech conversations",
 "videos.html":"Blipmood videos, reels, creator videos, short videos",
 "novels.html":"Blipmood novels, serialized stories, web novels, reading",
 "marketplace.html":"Blipmood marketplace, buy and sell, tech products Nigeria",
 "stories.html":"Blipmood stories, creator stories, community stories",
 "hashtags.html":"Blipmood hashtags, trending topics, explore posts",
 "download.html":"install Blipmood, Blipmood app, Blipmood Android, Blipmood iPhone",
 "launches.html":"Blipmood launches, new features, coming soon"};
export function injectSocialDefaults(html,fileName,origin="https://timzee-tech-blog.pages.dev"){
 if(!/<head\b[^>]*>[\s\S]*<\/head>/i.test(html)||!/<\/title>/i.test(html))return html;
 if(!/^[a-z0-9-]+\.html$/i.test(fileName))return html; // not staff/private screens
 const title=(html.match(/<title>([\s\S]*?)<\/title>/i)||[])[1]?.replace(/<[^>]+>/g,"").trim()||"Blipmood";
 const description=(html.match(/<meta\b[^>]*name=["']description["'][^>]*content=["']([^"']*)["']/i)||[])[1]||
   "Discover people, stories, videos and ideas on Blipmood.";
 const base=origin.replace(/\/+$/,"");
 const canonical=(html.match(/<link\b[^>]*rel=["']canonical["'][^>]*href=["']([^"']+)["']/i)||[])[1]||
   base+(fileName==="index.html"?"/":"/"+fileName);
 const metas=[
  ["property","og:site_name","Blipmood"],
  ["property","og:type","website"],
  ["property","og:title",title],
  ["property","og:description",description],
  ["property","og:url",canonical],
  ["property","og:image",BRAND_IMAGE],
  ["property","og:image:alt","Blipmood — Your world. Your mood."],
  ["name","twitter:card","summary_large_image"],
  ["name","twitter:title",title],
  ["name","twitter:description",description],
  ["name","twitter:image",BRAND_IMAGE],
  ["name","twitter:image:alt","Blipmood — Your world. Your mood."],
  ["property","og:locale","en_NG"]
 ];
 let additions="";
 for(const [kind,name,value] of metas){
   const regex=new RegExp("<meta\\b[^>]*\\b"+kind+"=[\"']"+name+"[\"'][^>]*>","i");
   if(!regex.test(html))additions+="    <meta "+kind+'="'+name+'" content="'+esc(value)+'">\n';
 }
 // In the old code, the OG URL used a canonical fallback but the real
 // rel=canonical element was missing on several public pages. Google should
 // receive the same canonical URL directly in the static HTML.
 const hasCanonical=/<link\b[^>]*\brel=["']canonical["'][^>]*>/i.test(html);
 const isNoindex=/<meta\b[^>]*\bname=["']robots["'][^>]*\bcontent=["'][^"']*noindex/i.test(html);
 if(!hasCanonical&&PUBLIC_INDEXABLE.has(fileName)&&!isNoindex)
  additions+='    <link rel="canonical" href="'+esc(canonical)+'">\n';
 // Public landing pages also get description/keywords/robots + WebPage
 // structured data when the source page does not already carry them.
 // Noindex/private pages are never upgraded to indexable by the build.
 if(PUBLIC_INDEXABLE.has(fileName)&&!isNoindex){
  if(!/<meta\b[^>]*\bname=["']description["']/i.test(html))
   additions+='    <meta name="description" content="'+esc(description)+'">\n';
  if(KEYWORDS[fileName]&&!/<meta\b[^>]*\bname=["']keywords["']/i.test(html))
   additions+='    <meta name="keywords" content="'+esc(KEYWORDS[fileName])+'">\n';
  if(!/<meta\b[^>]*\bname=["']robots["']/i.test(html))
   additions+='    <meta name="robots" content="index, follow">\n';
  if(fileName!=="index.html"&&!/application\/ld\+json/i.test(html)){
   const ld={"@context":"https://schema.org","@type":"WebPage",name:title,description,
    url:canonical,inLanguage:"en",
    isPartOf:{"@type":"WebSite",name:"Blipmood",url:base+"/"},
    publisher:{"@type":"Organization",name:"Blipmood",url:base+"/",
     parentOrganization:{"@type":"Organization",name:"Timzee Corp",
      url:"https://timzee-corp.netlify.app/",
      sameAs:["https://share.google/4QSObGwgGunRN3llb","https://share.google/Utq1HDeg6E3AzAFCC","https://anime.timzee.cc.cd/","https://media-downloader-docker.onrender.com/u/big_timzee"]}}};
   additions+='    <script type="application/ld+json">'+JSON.stringify(ld).replace(/</g,"\\u003c")+'</script>\n';
  }
 }
 // The earlier static article/profile placeholders refer to unrelated stock
 // photos. Prefer the real Blipmood card until the crawler-specific lookup.
 html=html.replace(/(<meta\b[^>]*\b(?:property|name)=["'](?:og:image|twitter:image)["'][^>]*content=["'])https:\/\/images\.unsplash\.com\/[^"']+/gi,"$1"+BRAND_IMAGE);
 return html.replace(/<\/head>/i,additions+"</head>");
}