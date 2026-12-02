import Link from 'next/link';
import SiteHeader from './site-header';
import SiteFooter from './site-footer';
import type {Show} from '../../lib/series-store';
export default function ShowLibrary({shows,kind}:{shows:Show[];kind:'ott'|'anime'}){
 const title=kind==='anime'?'Anime':'TV & OTT';
 return <><SiteHeader/><main className="show-library-page"><div className="show-library-heading"><span className="cinema-eyebrow">VITOENCODES / THE SERIES ARCHIVE</span><h1>{title}<span>.</span></h1><p>{kind==='anime'?'Anime series, seasons, episodes and carefully curated encodes.':'Television and streaming originals, organised by show, season and episode.'}</p><span className="show-library-count">{shows.length} {shows.length===1?'show':'shows'}</span></div><div className="show-library-grid">{shows.map(show=><Link className="show-library-card" href={'/'+(kind==='anime'?'anime':'tv-ott')+'/'+encodeURIComponent(show.slug)} key={show.id}><div className="show-library-art">{show.poster?<img src={show.poster} alt={show.title+' poster'}/>:<span>{show.title.slice(0,1)}</span>}</div><div className="show-library-copy"><span>{show.year||'Year unavailable'} · {show.seasons.length} {show.seasons.length===1?'season':'seasons'}</span><h2>{show.title}</h2><p>{show.genres||'Series archive'}</p></div></Link>)}</div>{!shows.length&&<p className="show-library-empty">New series are being prepared for the archive.</p>}</main><SiteFooter/></>;
}
