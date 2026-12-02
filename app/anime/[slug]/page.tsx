import {notFound} from 'next/navigation';
import type {Metadata} from 'next';
import {siteUrl} from '../../../lib/site-url';
import ShowDetail from '../../components/show-detail';
import {publicAnimeShows} from '../../../lib/public-series';
export const dynamic='force-dynamic';
export default async function AnimeShow({params}:{params:Promise<{slug:string}>}){const {slug}=await params;const show=(await publicAnimeShows()).find(item=>item.slug===slug);if(!show)notFound();return <ShowDetail show={show} kind="anime"/>;}
 
export async function generateMetadata({params}:{params:Promise<{slug:string}>}):Promise<Metadata>{const {slug}=await params;const show=(await publicAnimeShows()).find(item=>item.slug===slug);if(!show)return {title:'Anime not found | VITOENCODES',robots:{index:false,follow:false}};const title=show.title+' | VITOENCODES',description=(show.synopsis||'Explore anime seasons, episodes and available encodes.').slice(0,180),url=siteUrl()+'/anime/'+encodeURIComponent(show.slug);return {title,description,alternates:{canonical:url},openGraph:{title,description,url,type:'website',...(show.poster?{images:[show.poster]}:{})},twitter:{card:'summary_large_image',title,description,...(show.poster?{images:[show.poster]}:{})}};}
