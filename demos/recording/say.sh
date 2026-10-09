#!/bin/sh
# say.sh <port> <text> : type text at human pace into a seat, wait for idle, print the tail of the screen.
PORT=$1; shift; TEXT="$*"
case $PORT in 7801) PROMPT='^❯'; BUSY='esc to interrupt';; 7802) PROMPT='^›'; BUSY='esc to interrupt|Working';; *) PROMPT='%\s*$'; BUSY='zzzz';; esac
python3 -c "import json,sys;print(json.dumps({'text':sys.argv[1],'pace':'human'}))" "$TEXT" | curl -s -XPOST 127.0.0.1:$PORT/type -d @- >/dev/null
python3 -c "import json,sys;print(json.dumps({'seconds':(2 if sys.argv[1].startswith('%') else 5),'timeout':900,'ignore':['landfall','Update available'],'prompt':[sys.argv[1]],'busy':sys.argv[2].split('|')}))" "$PROMPT" "$BUSY" | curl -s -XPOST 127.0.0.1:$PORT/wait_idle -d @- | python3 -c "import json,sys;d=json.load(sys.stdin);print('['+str(d.get('result'))+']');print('\n'.join(l.rstrip() for l in d.get('screen',[]) if l.strip()))" | sed -E 's#/j/[A-Za-z0-9]+#/j/<code>#g'
