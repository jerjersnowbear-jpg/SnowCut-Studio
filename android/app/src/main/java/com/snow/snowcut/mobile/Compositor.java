package com.snow.snowcut.mobile;
import android.content.Context;
import android.graphics.*;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import java.util.*;

final class Compositor implements AutoCloseable {
 private final Context ctx;private final Project project;private final int w,h;
 private final IdentityHashMap<Project.Layer,MediaMetadataRetriever> videos=new IdentityHashMap<>();
 private final IdentityHashMap<Project.Layer,Bitmap> images=new IdentityHashMap<>();
 private final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG|Paint.FILTER_BITMAP_FLAG);
 Compositor(Context c,Project p,int w,int h){ctx=c;project=p;this.w=w;this.h=h;}
 Bitmap render(long time,Bitmap output)throws Exception {
  if(output==null)output=Bitmap.createBitmap(w,h,Bitmap.Config.ARGB_8888);
  Canvas canvas=new Canvas(output);canvas.drawColor(Color.BLACK);
  for(Project.Layer l:project.layers){
   if(!l.visual()||!l.active(time))continue;
   paint.setAlpha(Math.round(l.opacity*255));
   if(l.type.equals("title")){
    paint.setTypeface(Typeface.create("sans-serif-condensed",Typeface.BOLD));paint.setTextSize(w*.075f*l.scale);paint.setTextAlign(Paint.Align.CENTER);
    paint.setColor(Color.WHITE);long elapsed=time-l.start;float fade=Math.min(1f,Math.min(elapsed,Math.max(0,l.duration-elapsed))/Math.max(1f,Math.min(400f,l.duration/2f)));paint.setAlpha(Math.round(l.opacity*255*(l.animation.equals("fade")?fade:1f)));paint.setShadowLayer(5,2,3,Color.BLACK);
    String text=l.text;if(l.animation.equals("typewriter")){int count=text.codePointCount(0,text.length());int visible=Math.min(count,(int)(count*Math.min(1.0,elapsed/Math.max(1.0,l.duration*.65))));text=text.substring(0,text.offsetByCodePoints(0,visible));}
    String[] lines=text.split("\\n",-1);float y=l.y*h-(lines.length-1)*paint.getTextSize()*.55f;if(l.animation.equals("rise"))y+=h*.12f*(1-Math.min(1f,elapsed/500f));
    for(String line:lines){canvas.drawText(line,l.x*w,y,paint);y+=paint.getTextSize()*1.1f;}paint.clearShadowLayer();continue;
   }
   Bitmap b;boolean transientFrame=l.type.equals("video");
   if(transientFrame){
    MediaMetadataRetriever r=videos.get(l);
    if(r==null){r=new MediaMetadataRetriever();try{r.setDataSource(ctx,Uri.parse(l.uri));videos.put(l,r);}catch(Exception e){r.release();throw e;}}
    b=r.getScaledFrameAtTime((l.offset+time-l.start)*1000L,MediaMetadataRetriever.OPTION_CLOSEST,w,h);
   }else{
    b=images.get(l);if(b==null){
     ImageDecoder.Source s=ImageDecoder.createSource(ctx.getContentResolver(),Uri.parse(l.uri));
     b=ImageDecoder.decodeBitmap(s,(decoder,info,src)->{int iw=info.getSize().getWidth(),ih=info.getSize().getHeight();float fit=Math.min(1f,Math.min((float)w/iw,(float)h/ih));decoder.setTargetSize(Math.max(1,Math.round(iw*fit)),Math.max(1,Math.round(ih*fit)));decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);});images.put(l,b);
    }
   }
   if(b==null)throw new IllegalStateException("Cannot decode "+l.name);
   float s=Math.min((float)w/b.getWidth(),(float)h/b.getHeight())*l.scale;
   float bw=b.getWidth()*s,bh=b.getHeight()*s;
   canvas.drawBitmap(b,null,new RectF(l.x*w-bw/2,l.y*h-bh/2,l.x*w+bw/2,l.y*h+bh/2),paint);
   if(transientFrame)b.recycle();
  }
  return output;
 }
 public void close(){for(MediaMetadataRetriever r:videos.values())try{r.release();}catch(Exception ignored){} for(Bitmap b:images.values())b.recycle();videos.clear();images.clear();}
}
