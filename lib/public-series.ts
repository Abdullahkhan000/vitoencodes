import {unstable_cache} from 'next/cache';
import {listShows} from './series-store';
export const publicOttShows=unstable_cache(()=>listShows('ott',true),['public-series-ott-v1'],{tags:['public-series'],revalidate:900});
export const publicAnimeShows=unstable_cache(()=>listShows('anime',true),['public-series-anime-v1'],{tags:['public-series'],revalidate:900});
