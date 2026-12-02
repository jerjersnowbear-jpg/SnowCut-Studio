package com.snow.snowcut.mobile;

import java.util.List;

public final class Timeline {
    public static final long MAX_MS=60_000;
    public static final int MAX_LAYERS=16;
    private Timeline(){}
    public static long end(long start,long duration) {
        if(start<0 || duration<1 || start>MAX_MS || duration>MAX_MS-start)
            throw new IllegalArgumentException("Clips must fit within 60 seconds.");
        return start+duration;
    }
    public static boolean active(long start,long duration,long time) {
        return time>=start && time<end(start,duration);
    }
    public static long total(List<long[]> times) {
        long total=0; for(long[] t:times) total=Math.max(total,end(t[0],t[1]));return total;
    }
    public static void sourceRange(long offset,long duration,long source){if(offset<0||duration<1||source<1||offset>source||duration>source-offset)throw new IllegalArgumentException("Trim exceeds source duration");}
    public static void split(long duration,long at){if(at<=0||at>=duration)throw new IllegalArgumentException("Move playhead inside selected layer");}
    public static long[] drag(long start,long duration,long offset,long source,long delta,int mode){
        end(start,duration);long min=Math.min(100,duration);boolean bounded=source>0;
        if(mode==1){long lower=bounded?Math.max(-start,-offset):0;long d=Math.max(lower,Math.min(duration-min,delta));return new long[]{start+d,duration-d,bounded?offset+d:offset};}
        if(mode==2){long max=MAX_MS-start;if(bounded)max=Math.min(max,source-offset);else max=Math.min(max,duration);return new long[]{start,Math.max(min,Math.min(max,duration+delta)),offset};}
        return new long[]{Math.max(0,Math.min(MAX_MS-duration,start+delta)),duration,offset};
    }
    public static int samples(long ms,int rate) { return (int)(ms*rate/1000L); }
    public static float clamp(float value,float min,float max) {
        if(!Float.isFinite(value)) throw new IllegalArgumentException("Non-finite value");
        return Math.max(min,Math.min(max,value));
    }
}
