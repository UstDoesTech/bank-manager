# python3 tools/demo/compose.py [scene ...] (run from the output folder): composes the filmed scenes, or only those named.
# Lays each filmed phone scene into the 1080x1920 frame with its caption, then joins them into one MP4.
import subprocess, json, os, sys
S = ['a-title', 'b-mood', 'c-tap', 'd-id', 'e-docs', 'f-approve', 'g-walkout', 'h-struggle', 'i-visit', 'j-room']
ENC = ['-c:v', 'libx264', '-crf', '18', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-r', '30']
os.makedirs('comp', exist_ok=True)
room = json.loads(open('roomimg.json').read()) if os.path.exists('roomimg.json') else None
def run(args, out):
    tmp = out[:-4] + '.tmp.mp4'
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error'] + args + ENC + [tmp], check=True); os.replace(tmp, out)
for name in S:
    if len(sys.argv) > 1 and name not in sys.argv[1:]: continue
    src = f'scenes/{name}.mp4'
    fc = ('color=c=0x0d1f1b:s=1080x1920:r=30[bg];[0:v]setsar=1,split[v0][v1];[v0]scale=694:1500:flags=lanczos[s];[bg][s]overlay=193:330:shortest=1[a];'
          '[a][1:v]overlay=0:0[b];[2:v]format=rgba,fade=in:st=0:d=0.35:alpha=1[c];[b][c]overlay=0:0:shortest=1')
    tail = ',fade=in:st=0:d=0.5' if name == 'a-title' else ''
    if name == 'j-room' and room:
        x, y, w, h = [round(v * 2) for v in room]
        W = 1000; H = round(h * W / w)
        fc += (f'[d];[v1]crop={w}:{h}:{x}:{y},scale={W}:{H}:flags=lanczos,pad={W+16}:{H+16}:8:8:color=0xf3ecd9,pad={W+20}:{H+20}:2:2:color=0x15110e,'
               f'format=rgba,fade=in:st=1.0:d=0.4:alpha=1[z];[d][z]overlay={(1080-W-20)//2}:1180{tail},format=yuv420p')
    else:
        fc += f'{tail},format=yuv420p[out];[v1]nullsink'
    run(['-i', src, '-i', 'art/frame.png', '-loop', '1', '-framerate', '30', '-i', f'art/cap-{name}.png', '-filter_complex', fc] + (['-map', '[out]'] if '[out]' in fc else []), f'comp/{name}.mp4')
    print('composed', name, flush=True)
# the end card: the last picture on the phone, dimmed, with the name and "coming in the next release"
if len(sys.argv) == 1 or 'k-end' in sys.argv[1:]:
    fc = ('color=c=0x0d1f1b:s=1080x1920:r=30,trim=duration=3.4[bg];[0:v]scale=694:1500:flags=lanczos,setsar=1[s];[bg][s]overlay=193:330[a];[a][1:v]overlay=0:0[b];'
          'color=c=black@0.78:s=1080x1920:r=30,trim=duration=3.4,format=rgba,fade=in:st=0:d=0.6:alpha=1[k];[b][k]overlay=0:0[c];'
          '[2:v]format=rgba,fade=in:st=0.35:d=0.5:alpha=1[e];[c][e]overlay=0:0:shortest=1,fade=out:st=2.8:d=0.6,format=yuv420p')
    run(['-loop', '1', '-framerate', '30', '-i', 'scenes/last.jpg', '-i', 'art/frame.png', '-loop', '1', '-framerate', '30', '-i', 'art/end.png', '-filter_complex', fc, '-t', '3.4'], 'comp/k-end.mp4')
    print('composed k-end')
open('comp/list.txt', 'w').write(''.join(f"file '{n}.mp4'\n" for n in S + ['k-end']))
subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', 'comp/list.txt', '-c', 'copy', '-movflags', '+faststart', 'bank-manager-new-release-demo.tmp.mp4'], check=True)
os.replace('bank-manager-new-release-demo.tmp.mp4', 'bank-manager-new-release-demo.mp4'); print('joined')
