import {notFound} from 'next/navigation';
import ShowDetail from '../../components/show-detail';
import {publicAnimeShows} from '../../../lib/public-series';
export const dynamic='force-dynamic';
export default async function AnimeShow({params}:{params:Promise<{slug:string}>}){const {slug}=await params;const show=(await publicAnimeShows()).find(item=>item.slug===slug);if(!show)notFound();return <ShowDetail show={show} kind="anime"/>;}
