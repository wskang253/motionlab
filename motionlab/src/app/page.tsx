'use client';
import dynamic from 'next/dynamic';
import {OFFLINE} from '../lib/build';
import {LandingPage} from '../components/landing/LandingPage';

// Only the offline export mounts the application, auth and real analysis clients.
const OfflineApp=dynamic(()=>import('../components/OfflineApp'));
export default function Home(){return OFFLINE?<OfflineApp/>:<LandingPage/>;}
