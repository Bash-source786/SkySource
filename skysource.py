"""SkySource command-line client. Set SKYSOURCE_URL and SKYSOURCE_ACCESS_TOKEN."""
import argparse
import json
import os
import sys
import time
import httpx

BASE = os.getenv("SKYSOURCE_URL", "http://127.0.0.1:8000").rstrip("/")
TOKEN = os.getenv("SKYSOURCE_ACCESS_TOKEN", "")

def client():
    headers={"Authorization":"Bearer "+TOKEN} if TOKEN else {}
    return httpx.Client(base_url=BASE,headers=headers,timeout=30)

def main():
    parser=argparse.ArgumentParser(prog="skysource",description="Control your persistent SkySource agents.")
    parser.add_argument("--project",default="default",help="Workspace ID")
    sub=parser.add_subparsers(dest="command",required=True)
    chat=sub.add_parser("chat",help="Give your agent a task"); chat.add_argument("prompt",nargs="+"); chat.add_argument("--agent")
    sub.add_parser("status",help="Show recent agent tasks")
    terminal=sub.add_parser("terminal",help="Run a command in the workspace"); terminal.add_argument("command",nargs="+")
    browser=sub.add_parser("browser",help="Open a URL in the persistent browser"); browser.add_argument("url")
    sub.add_parser("agents",help="List agents in this workspace")
    create=sub.add_parser("new-agent",help="Create a specialist agent"); create.add_argument("name"); create.add_argument("instructions")
    args=parser.parse_args()
    try:
        with client() as c:
            if args.command=="chat":
                payload={"project_id":args.project,"message":" ".join(args.prompt)}
                if args.agent: payload["agent_id"]=args.agent
                task=c.post("/api/chat",json=payload).raise_for_status().json()["task_id"]
                print("Task:",task)
                last=0
                while True:
                    ev=c.get(f"/api/projects/{args.project}/events",params={"after":last}).raise_for_status().json()
                    for item in ev:
                        last=max(last,item["id"]); typ=item["type"]; data=item["data"]
                        if typ=="assistant_message": print("\n"+data["content"]+"\n")
                        elif typ in ("tool_started","browser_navigated","task_started"): print("•",typ,data)
                        elif typ=="task_failed": print("FAILED:",data.get("error","unknown error")); return 1
                        elif typ=="task_completed": print("Completed."); return 0
                    time.sleep(1.5)
            elif args.command=="status":
                rows=c.get(f"/api/projects/{args.project}/tasks").raise_for_status().json()
                for row in rows: print(row["status"].upper(),row["id"][:10],row["prompt"])
            elif args.command=="terminal":
                r=c.post("/api/terminal",json={"project_id":args.project,"command":" ".join(args.command)}).raise_for_status().json()
                print(r["output"],end=""); return int(r["exit_code"] or 0)
            elif args.command=="browser":
                r=c.post(f"/api/browser/{args.project}/navigate",json={"url":args.url}).raise_for_status().json()
                print(json.dumps(r,indent=2))
            elif args.command=="agents":
                for a in c.get(f"/api/agents/{args.project}").raise_for_status().json(): print(a["id"],"—",a["name"],"—",a["instructions"])
            elif args.command=="new-agent":
                r=c.post("/api/agents",json={"project_id":args.project,"name":args.name,"instructions":args.instructions}).raise_for_status().json()
                print("Created:",r["id"],r["name"])
    except httpx.HTTPError as e:
        print("SkySource error:",e,file=sys.stderr); return 1
    return 0

if __name__=="__main__":
    raise SystemExit(main())
