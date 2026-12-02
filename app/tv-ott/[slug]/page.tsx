import {notFound} from 'next/navigation';
import ShowDetail from '../../components/show-detail';
import {publicOttShows} from '../../../lib/public-series';
export const dynamic='force-dynamic';
export default async function TvOttShow({params}:{params:Promise<{slug:string}>}){const {slug}=await params;const show=(await publicOttShows()).find(item=>item.slug===slug);if(!show)notFound();return <ShowDetail show={show} kind="ott"/>;}
