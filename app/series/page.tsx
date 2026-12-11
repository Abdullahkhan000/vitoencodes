import ShowLibrary from '../components/show-library';
import {publicOttShows} from '../../lib/public-series';
export const dynamic='force-dynamic';
export const metadata={title:'Series | VITOENCODES',description:'Explore television and streaming series by season and episode.'};
export default async function SeriesPage(){return <ShowLibrary shows={await publicOttShows()} kind="ott"/>;}
