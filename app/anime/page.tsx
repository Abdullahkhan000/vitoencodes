import ShowLibrary from '../components/show-library';
import {publicAnimeShows} from '../../lib/public-series';
export const dynamic='force-dynamic';
export const metadata={title:'Anime | VITOENCODES',description:'Explore anime series, seasons, episodes and encodes.'};
export default async function AnimePage(){return <ShowLibrary shows={await publicAnimeShows()} kind="anime"/>;}
