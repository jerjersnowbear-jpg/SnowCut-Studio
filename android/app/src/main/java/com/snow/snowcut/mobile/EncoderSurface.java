package com.snow.snowcut.mobile;
import android.graphics.Bitmap;
import android.opengl.*;
import android.view.Surface;
import java.nio.*;

final class EncoderSurface implements AutoCloseable {
 private EGLDisplay display=EGL14.EGL_NO_DISPLAY;
 private EGLContext context=EGL14.EGL_NO_CONTEXT;
 private EGLSurface surface=EGL14.EGL_NO_SURFACE;
 private int program,texture,position,uv; private final int w,h;
 private static final int RECORDABLE=0x3142;
 private final FloatBuffer verts=buffer(new float[]{-1,-1,0,1, 1,-1,1,1, -1,1,0,0, 1,1,1,0});
 private static FloatBuffer buffer(float[] a){FloatBuffer b=ByteBuffer.allocateDirect(a.length*4).order(ByteOrder.nativeOrder()).asFloatBuffer();b.put(a).position(0);return b;}
 private static void check(boolean b,String s){if(!b)throw new IllegalStateException(s);}
 EncoderSurface(Surface input,int w,int h){
  this.w=w;this.h=h;
  try{
   display=EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY);int[] ver=new int[2];
   check(EGL14.eglInitialize(display,ver,0,ver,1),"EGL init failed");
   int[] attrs={EGL14.EGL_RED_SIZE,8,EGL14.EGL_GREEN_SIZE,8,EGL14.EGL_BLUE_SIZE,8,EGL14.EGL_RENDERABLE_TYPE,4,EGL14.EGL_SURFACE_TYPE,EGL14.EGL_WINDOW_BIT,RECORDABLE,1,EGL14.EGL_NONE};
   EGLConfig[] configs=new EGLConfig[1];int[] count=new int[1];check(EGL14.eglChooseConfig(display,attrs,0,configs,0,1,count,0)&&count[0]>0,"No recordable EGL config");
   context=EGL14.eglCreateContext(display,configs[0],EGL14.EGL_NO_CONTEXT,new int[]{EGL14.EGL_CONTEXT_CLIENT_VERSION,2,EGL14.EGL_NONE},0);
   surface=EGL14.eglCreateWindowSurface(display,configs[0],input,new int[]{EGL14.EGL_NONE},0);
   check(EGL14.eglMakeCurrent(display,surface,surface,context),"EGL make current failed");
   int vs=shader(GLES20.GL_VERTEX_SHADER,"attribute vec2 pos; attribute vec2 uv; varying vec2 v; void main(){gl_Position=vec4(pos,0.,1.);v=uv;}");
   int fs=shader(GLES20.GL_FRAGMENT_SHADER,"precision mediump float; varying vec2 v; uniform sampler2D tex; void main(){gl_FragColor=texture2D(tex,v);}");
   program=GLES20.glCreateProgram();GLES20.glAttachShader(program,vs);GLES20.glAttachShader(program,fs);GLES20.glLinkProgram(program);
   int[] ok=new int[1];GLES20.glGetProgramiv(program,GLES20.GL_LINK_STATUS,ok,0);check(ok[0]==1,GLES20.glGetProgramInfoLog(program));
   GLES20.glDeleteShader(vs);GLES20.glDeleteShader(fs);GLES20.glUseProgram(program);
   position=GLES20.glGetAttribLocation(program,"pos");uv=GLES20.glGetAttribLocation(program,"uv");
   int[] t=new int[1];GLES20.glGenTextures(1,t,0);texture=t[0];GLES20.glBindTexture(GLES20.GL_TEXTURE_2D,texture);
   GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D,GLES20.GL_TEXTURE_MIN_FILTER,GLES20.GL_LINEAR);GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D,GLES20.GL_TEXTURE_MAG_FILTER,GLES20.GL_LINEAR);
   GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D,GLES20.GL_TEXTURE_WRAP_S,GLES20.GL_CLAMP_TO_EDGE);GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D,GLES20.GL_TEXTURE_WRAP_T,GLES20.GL_CLAMP_TO_EDGE);
  }catch(RuntimeException e){close();throw e;}
 }
 private int shader(int type,String src){int s=GLES20.glCreateShader(type);GLES20.glShaderSource(s,src);GLES20.glCompileShader(s);int[] ok=new int[1];GLES20.glGetShaderiv(s,GLES20.GL_COMPILE_STATUS,ok,0);check(ok[0]==1,GLES20.glGetShaderInfoLog(s));return s;}
 void frame(Bitmap b,long nanos){
  GLES20.glViewport(0,0,w,h);GLES20.glUseProgram(program);GLES20.glActiveTexture(GLES20.GL_TEXTURE0);GLES20.glBindTexture(GLES20.GL_TEXTURE_2D,texture);
  GLUtils.texImage2D(GLES20.GL_TEXTURE_2D,0,b,0);GLES20.glUniform1i(GLES20.glGetUniformLocation(program,"tex"),0);
  verts.position(0);GLES20.glEnableVertexAttribArray(position);GLES20.glVertexAttribPointer(position,2,GLES20.GL_FLOAT,false,16,verts);
  verts.position(2);GLES20.glEnableVertexAttribArray(uv);GLES20.glVertexAttribPointer(uv,2,GLES20.GL_FLOAT,false,16,verts);
  GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP,0,4);
  check(EGLExt.eglPresentationTimeANDROID(display,surface,nanos),"EGL presentation failed");
  check(EGL14.eglSwapBuffers(display,surface),"Encoder surface swap failed");
 }
 public void close(){
  if(display!=EGL14.EGL_NO_DISPLAY){
   EGL14.eglMakeCurrent(display,EGL14.EGL_NO_SURFACE,EGL14.EGL_NO_SURFACE,EGL14.EGL_NO_CONTEXT);
   if(surface!=EGL14.EGL_NO_SURFACE)EGL14.eglDestroySurface(display,surface);
   if(context!=EGL14.EGL_NO_CONTEXT)EGL14.eglDestroyContext(display,context);
   EGL14.eglReleaseThread();EGL14.eglTerminate(display);display=EGL14.EGL_NO_DISPLAY;
  }
 }
}
