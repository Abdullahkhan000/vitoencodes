import {cookies} from 'next/headers';
import {notFound} from 'next/navigation';
import {SESSION_COOKIE,validAdminSession} from '../../../lib/auth';
import SeriesManager from '../series-manager';
export const dynamic='force-dynamic';
export const metadata={title:'Series management | VITOENCODES',robots:{index:false,follow:false}};
export default async function AdminSeries(){const jar=await cookies();if(!(await validAdminSession(jar.get(SESSION_COOKIE)?.value)))notFound();return <SeriesManager/>;}
