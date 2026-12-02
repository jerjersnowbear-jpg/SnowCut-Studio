package com.snow.snowcut.mobile;
import android.content.*;
import android.graphics.Bitmap;
import android.media.*;
import android.net.Uri;
import android.os.SystemClock;
import android.view.Surface;
import java.io.*;
import java.nio.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.IntConsumer;

final class Exporter {
 private static final int RATE=48000,FPS=24;
 private static final String VIDEO="video/avc",AUDIO="audio/mp4a-latm";
 private final Context ctx;private final Project p;private final AtomicBoolean cancel;private final IntConsumer progress;
 Exporter(Context c,Project p,AtomicBoolean cancel,IntConsumer progress){ctx=c;this.p=p;this.cancel=cancel;this.progress=progress;}
 private void check() throws IOException {if(cancel.get()||Thread.currentThread().isInterrupted())throw new IOException("Export cancelled");}
 File run()throws Exception{
  if(p.duration()==0)throw new IOException("Timeline is empty");
  if(ctx.getCacheDir().getUsableSpace()<Math.max(50_000_000L,p.duration()*2500L))throw new IOException("Insufficient free storage for export");
  for(Project.Layer l:p.layers){check();if(l.type.equals("video")||l.type.equals("audio")){try(MediaMetadataRetriever r=new MediaMetadataRetriever()){r.setDataSource(ctx,Uri.parse(l.uri));String d=r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);Timeline.sourceRange(l.offset,l.duration,Long.parseLong(d));}catch(Exception err){throw new IOException("Check source trim or file access: "+l.name,err);}}}
  File v=File.createTempFile("snow-video-", ".mp4",ctx.getCacheDir()),a=File.createTempFile("snow-audio-", ".mp4",ctx.getCacheDir()),out=File.createTempFile("snow-export-", ".mp4",ctx.getCacheDir());
  boolean ok=false;
  try{video(v);check();audio(a);check();merge(v,a,out);check();ok=true;progress.accept(100);return out;}
  finally{v.delete();a.delete();if(!ok)out.delete();}
 }
 private final class Writer implements AutoCloseable {
  final MediaMuxer mux;int track=-1;boolean started=false,eos=false;
  Writer(File f)throws IOException{mux=new MediaMuxer(f.getAbsolutePath(),MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);}
  void drain(MediaCodec codec,boolean finish)throws Exception{
   MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();long last=SystemClock.elapsedRealtime();
   while(!eos){check();int idx=codec.dequeueOutputBuffer(info,finish?10000:0);
    if(idx==MediaCodec.INFO_TRY_AGAIN_LATER){if(!finish)return;if(SystemClock.elapsedRealtime()-last>30000)throw new IOException("Encoder stalled");continue;}
    if(idx==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED){if(started)throw new IOException("Unexpected format change");track=mux.addTrack(codec.getOutputFormat());mux.start();started=true;continue;}
    if(idx<0)continue;last=SystemClock.elapsedRealtime();
    try{if(info.size>0&&(info.flags&MediaCodec.BUFFER_FLAG_CODEC_CONFIG)==0){if(!started)throw new IOException("Encoder has no output format");ByteBuffer b=codec.getOutputBuffer(idx);b.position(info.offset);b.limit(info.offset+info.size);mux.writeSampleData(track,b,info);}
     eos=(info.flags&MediaCodec.BUFFER_FLAG_END_OF_STREAM)!=0;
    }finally{codec.releaseOutputBuffer(idx,false);}
   }
  }
  public void close(){try{if(started)mux.stop();}finally{mux.release();}}
 }
 private void video(File f)throws Exception{
  int w=p.width(),h=p.height(),frames=(int)((p.duration()*FPS+999)/1000);
  MediaFormat fmt=MediaFormat.createVideoFormat(VIDEO,w,h);fmt.setInteger(MediaFormat.KEY_COLOR_FORMAT,MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface);fmt.setInteger(MediaFormat.KEY_BIT_RATE,5_000_000);fmt.setInteger(MediaFormat.KEY_FRAME_RATE,FPS);fmt.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL,1);
  MediaCodec codec=MediaCodec.createEncoderByType(VIDEO);Surface input=null;Bitmap bitmap=null;boolean started=false;
  try{codec.configure(fmt,null,null,MediaCodec.CONFIGURE_FLAG_ENCODE);input=codec.createInputSurface();codec.start();started=true;
   try(Writer out=new Writer(f);EncoderSurface gl=new EncoderSurface(input,w,h);Compositor c=new Compositor(ctx,p,w,h)){
    for(int i=0;i<frames;i++){check();out.drain(codec,false);bitmap=c.render(i*1000L/FPS,bitmap);gl.frame(bitmap,i*1_000_000_000L/FPS);out.drain(codec,false);progress.accept(i*70/frames);}
    codec.signalEndOfInputStream();out.drain(codec,true);
   }
  }finally{if(bitmap!=null)bitmap.recycle();try{if(started)codec.stop();}finally{codec.release();if(input!=null)input.release();}}
 }
 private void audio(File f)throws Exception{
  int samples=Timeline.samples(p.duration(),RATE);float[] mix=new float[samples*2];
  int count=0;for(Project.Layer l:p.layers){check();if((l.type.equals("audio")||l.type.equals("video"))&&l.volume>0)mixLayer(l,mix);progress.accept(70+(++count)*15/Math.max(1,p.layers.size()));}
  MediaFormat fmt=MediaFormat.createAudioFormat(AUDIO,RATE,2);fmt.setInteger(MediaFormat.KEY_AAC_PROFILE,MediaCodecInfo.CodecProfileLevel.AACObjectLC);fmt.setInteger(MediaFormat.KEY_BIT_RATE,192000);
  MediaCodec codec=MediaCodec.createEncoderByType(AUDIO);boolean started=false;
  try{codec.configure(fmt,null,null,MediaCodec.CONFIGURE_FLAG_ENCODE);codec.start();started=true;
   try(Writer out=new Writer(f)){
    int pos=0;long last=SystemClock.elapsedRealtime();boolean done=false;
    while(!done){check();out.drain(codec,false);int idx=codec.dequeueInputBuffer(10000);
     if(idx<0){if(SystemClock.elapsedRealtime()-last>30000)throw new IOException("Audio encoder stalled");continue;}last=SystemClock.elapsedRealtime();
     ByteBuffer b=codec.getInputBuffer(idx);b.clear();b.order(ByteOrder.LITTLE_ENDIAN);
     int n=Math.min(samples-pos,Math.min(1024,b.remaining()/4));
     if(n==0){codec.queueInputBuffer(idx,0,0,pos*1_000_000L/RATE,MediaCodec.BUFFER_FLAG_END_OF_STREAM);done=true;}
     else{for(int i=0;i<n*2;i++){float x=Math.max(-1,Math.min(1,mix[pos*2+i]));b.putShort((short)Math.round(x*32767));}codec.queueInputBuffer(idx,0,n*4,pos*1_000_000L/RATE,0);pos+=n;}
    }out.drain(codec,true);
   }
  }finally{try{if(started)codec.stop();}finally{codec.release();}}
 }
 private void mixLayer(Project.Layer l,float[] mix)throws Exception{
  MediaExtractor ex=new MediaExtractor();MediaCodec dec=null;boolean started=false;
  try{ex.setDataSource(ctx,Uri.parse(l.uri),null);MediaFormat fmt=null;
   for(int i=0;i<ex.getTrackCount();i++){MediaFormat f=ex.getTrackFormat(i);String mime=f.getString(MediaFormat.KEY_MIME);if(mime!=null&&mime.startsWith("audio/")){fmt=f;ex.selectTrack(i);break;}}
   if(fmt==null){if(l.type.equals("audio"))throw new IOException("No audio track in "+l.name);return;}
   int rate=fmt.getInteger(MediaFormat.KEY_SAMPLE_RATE),channels=fmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT),encoding=AudioFormat.ENCODING_PCM_16BIT;
   long from=l.offset*1000L,to=(l.offset+l.duration)*1000L;
   ex.seekTo(from,MediaExtractor.SEEK_TO_PREVIOUS_SYNC);dec=MediaCodec.createDecoderByType(fmt.getString(MediaFormat.KEY_MIME));dec.configure(fmt,null,null,0);dec.start();started=true;
   boolean inputDone=false,outputDone=false;MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();long last=SystemClock.elapsedRealtime();
   while(!outputDone){check();if(SystemClock.elapsedRealtime()-last>30000)throw new IOException("Decoder stalled: "+l.name);
    if(!inputDone){int i=dec.dequeueInputBuffer(5000);if(i>=0){ByteBuffer b=dec.getInputBuffer(i);b.clear();long ts=ex.getSampleTime();int n=ts<0||ts>=to?-1:ex.readSampleData(b,0);
     if(n<0){dec.queueInputBuffer(i,0,0,0,MediaCodec.BUFFER_FLAG_END_OF_STREAM);inputDone=true;}else{dec.queueInputBuffer(i,0,n,ts,0);ex.advance();}last=SystemClock.elapsedRealtime();}}
    int o=dec.dequeueOutputBuffer(info,5000);
    if(o==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED){MediaFormat ff=dec.getOutputFormat();rate=ff.getInteger(MediaFormat.KEY_SAMPLE_RATE);channels=ff.getInteger(MediaFormat.KEY_CHANNEL_COUNT);if(ff.containsKey(MediaFormat.KEY_PCM_ENCODING))encoding=ff.getInteger(MediaFormat.KEY_PCM_ENCODING);continue;}
    if(o<0)continue;last=SystemClock.elapsedRealtime();
    try{if(info.size>0){
      if(encoding!=AudioFormat.ENCODING_PCM_16BIT&&encoding!=AudioFormat.ENCODING_PCM_FLOAT)throw new IOException("Unsupported PCM format");
      ByteBuffer b=dec.getOutputBuffer(o).duplicate().order(ByteOrder.LITTLE_ENDIAN);b.position(info.offset);b.limit(info.offset+info.size);
      int bytes=encoding==AudioFormat.ENCODING_PCM_FLOAT?4:2,frames=b.remaining()/(bytes*channels);
      for(int j=0;j<frames;j++){
       float left=0,right=0;for(int ch=0;ch<channels;ch++){float x=bytes==4?b.getFloat():b.getShort()/32768f;if(ch==0)left=x;if(ch==1)right=x;}
       if(channels==1)right=left;
       long us=info.presentationTimeUs-from+j*1_000_000L/rate;
       long next=info.presentationTimeUs-from+(j+1)*1_000_000L/rate;
       if(next<=0||us>=l.duration*1000L)continue;
       int start=(int)((l.start*1000L+Math.max(0,us))*RATE/1_000_000L),end=(int)((l.start*1000L+Math.min(l.duration*1000L,next))*RATE/1_000_000L);
       for(int k=Math.max(0,start);k<Math.min(mix.length/2,end);k++){mix[k*2]+=left*l.volume;mix[k*2+1]+=right*l.volume;}
      }
     }outputDone=(info.flags&MediaCodec.BUFFER_FLAG_END_OF_STREAM)!=0;
    }finally{dec.releaseOutputBuffer(o,false);}
   }
  }finally{if(dec!=null){try{if(started)dec.stop();}finally{dec.release();}}ex.release();}
 }
 private void merge(File v,File a,File out)throws Exception{
  MediaExtractor ve=new MediaExtractor(),ae=new MediaExtractor();MediaMuxer mux=new MediaMuxer(out.getAbsolutePath(),MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);boolean started=false;
  try{ve.setDataSource(v.getAbsolutePath());ae.setDataSource(a.getAbsolutePath());ve.selectTrack(0);ae.selectTrack(0);int vt=mux.addTrack(ve.getTrackFormat(0)),at=mux.addTrack(ae.getTrackFormat(0));mux.start();started=true;
   ByteBuffer b=ByteBuffer.allocateDirect(8*1024*1024);MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();
   while(ve.getSampleTime()>=0||ae.getSampleTime()>=0){check();boolean useV=ae.getSampleTime()<0||(ve.getSampleTime()>=0&&ve.getSampleTime()<=ae.getSampleTime());MediaExtractor ex=useV?ve:ae;b.clear();int n=ex.readSampleData(b,0);if(n<0)break;info.set(0,n,ex.getSampleTime(),(ex.getSampleFlags()&MediaExtractor.SAMPLE_FLAG_SYNC)!=0?MediaCodec.BUFFER_FLAG_KEY_FRAME:0);b.position(0);b.limit(n);mux.writeSampleData(useV?vt:at,b,info);ex.advance();}
  }finally{try{if(started)mux.stop();}finally{mux.release();ve.release();ae.release();}}
 }
}
