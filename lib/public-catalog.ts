import {unstable_cache} from 'next/cache';
import {listReleases} from './store';
// Public catalog data is shared across visitors; admin writes invalidate this tag immediately.
export const publicCatalog=unstable_cache(()=>listReleases(true,true),['public-catalog-v2'],{tags:['public-catalog'],revalidate:900});

export const publicCatalogFull=unstable_cache(()=>listReleases(true),['public-catalog-full-v1'],{tags:['public-catalog'],revalidate:900});