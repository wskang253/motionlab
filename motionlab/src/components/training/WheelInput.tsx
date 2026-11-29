
'use client';
import {NumberPicker} from './Picker';
export function WheelInput(props:{label:string;value:number;onChange:(n:number)=>void;step:number;max:number}){return <NumberPicker {...props}/>;}
