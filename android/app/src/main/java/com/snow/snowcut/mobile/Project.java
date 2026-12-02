package com.snow.snowcut.mobile;
import android.net.Uri;
import org.json.*;
import java.util.*;

final class Project {
 static final class Layer {
  String type,name,uri="",text="",animation="none";
  long start=0,duration=5000,offset=0,sourceDuration=0;
  float x=.5f,y=.5f,scale=1f,volume=1f,opacity=1f;
  Layer(String t,String n){type=t;name=n;}
  boolean active(long ms){return Timeline.active(start,duration,ms);}
  boolean visual(){return !type.equals("audio");}
  JSONObject json() throws JSONException {
   return new JSONObject().put("type",type).put("name",name).put("uri",uri).put("text",text)
    .put("start",start).put("duration",duration).put("offset",offset).put("sourceDuration",sourceDuration).put("animation",animation).put("x",x).put("y",y)
    .put("scale",scale).put("volume",volume).put("opacity",opacity);
  }
  static Layer read(JSONObject o)throws JSONException {
   String t=o.getString("type");if(!Arrays.asList("video","image","audio","title").contains(t))throw new JSONException("Unknown layer");
   Layer l=new Layer(t,o.getString("name"));l.uri=o.optString("uri");l.text=o.optString("text");
   l.start=o.getLong("start");l.duration=o.getLong("duration");l.offset=Math.max(0,o.optLong("offset"));l.sourceDuration=o.optLong("sourceDuration",0);l.animation=o.optString("animation","none");if(!Arrays.asList("none","fade","rise","typewriter").contains(l.animation))l.animation="none";if(l.sourceDuration>0&&(t.equals("video")||t.equals("audio")))Timeline.sourceRange(l.offset,l.duration,l.sourceDuration);
   Timeline.end(l.start,l.duration); l.x=Timeline.clamp((float)o.optDouble("x",.5),0,1);l.y=Timeline.clamp((float)o.optDouble("y",.5),0,1);
   l.scale=Timeline.clamp((float)o.optDouble("scale",1),.1f,2);l.volume=Timeline.clamp((float)o.optDouble("volume",1),0,2);l.opacity=Timeline.clamp((float)o.optDouble("opacity",1),0,1);
   if(!t.equals("title")&&!"content".equals(Uri.parse(l.uri).getScheme()))throw new JSONException("Only local document URIs are supported");
   return l;
  }
 }
 final ArrayList<Layer> layers=new ArrayList<>();
 String aspect="16:9";
 long duration(){ArrayList<long[]> t=new ArrayList<>();for(Layer l:layers)t.add(new long[]{l.start,l.duration});return Timeline.total(t);}
 int width(){return aspect.equals("9:16")?720:aspect.equals("1:1")?720:1280;}
 int height(){return aspect.equals("9:16")?1280:720;}
 String encode() throws JSONException {JSONArray a=new JSONArray();for(Layer l:layers)a.put(l.json());return new JSONObject().put("schema",1).put("aspect",aspect).put("layers",a).toString();}
 static Project decode(String s)throws JSONException {
  Project p=new Project();JSONObject o=new JSONObject(s);p.aspect=o.optString("aspect","16:9");if(!Arrays.asList("16:9","9:16","1:1").contains(p.aspect))p.aspect="16:9";
  JSONArray a=o.getJSONArray("layers");if(a.length()>Timeline.MAX_LAYERS)throw new JSONException("Layer limit");
  for(int i=0;i<a.length();i++)p.layers.add(Layer.read(a.getJSONObject(i)));return p;
 }
}
