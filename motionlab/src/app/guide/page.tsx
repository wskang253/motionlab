import type {Metadata} from 'next';
import {UsageGuide} from '../../components/landing/UsageGuide';

export const metadata:Metadata={title:'사용법 · MotionLab',description:'MotionLab 오프라인판 설치, 촬영 준비, 화면별 사용 순서와 문제 해결.'};
export default function GuidePage(){return <UsageGuide/>;}
