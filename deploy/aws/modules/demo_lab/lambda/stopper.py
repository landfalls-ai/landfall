"""Stop a demo lab that was left running (specs/20261003-040000-demo-lab, Build v1).

Every lab instance (tag landfall:demo-lab=true) that is running is stopped when either:
- it started more than MAX_HOURS ago and its landfall:keep-until tag (an ISO time `lab up --hours`
  writes) is absent or past; or
- it started more than IDLE_MINUTES ago and its CPU stayed under 3% for the last IDLE_MINUTES,
  again unless keep-until is in the future.
"""
import os
from datetime import datetime, timedelta, timezone

import boto3

ec2 = boto3.client("ec2")
cloudwatch = boto3.client("cloudwatch")


def _keep_until(tags):
    raw = tags.get("landfall:keep-until")
    if not raw:
        return None
    try:
        return datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        return None


def _idle(instance_id, now, minutes):
    points = cloudwatch.get_metric_statistics(
        Namespace="AWS/EC2",
        MetricName="CPUUtilization",
        Dimensions=[{"Name": "InstanceId", "Value": instance_id}],
        StartTime=now - timedelta(minutes=minutes),
        EndTime=now,
        Period=300,
        Statistics=["Average"],
    )["Datapoints"]
    # Basic monitoring reports every 5 minutes; ask for most of the window before calling it idle.
    return len(points) >= max(1, minutes // 5 - 1) and all(p["Average"] < 3.0 for p in points)


def handler(event, context):
    now = datetime.now(timezone.utc)
    max_age = timedelta(hours=float(os.environ.get("MAX_HOURS", "4")))
    idle_minutes = int(os.environ.get("IDLE_MINUTES", "45"))
    pages = ec2.get_paginator("describe_instances").paginate(
        Filters=[
            {"Name": "tag:landfall:demo-lab", "Values": ["true"]},
            {"Name": "instance-state-name", "Values": ["running"]},
        ]
    )
    stopped = []
    for page in pages:
        for reservation in page["Reservations"]:
            for instance in reservation["Instances"]:
                tags = {t["Key"]: t["Value"] for t in instance.get("Tags", [])}
                keep = _keep_until(tags)
                if keep and keep > now:
                    continue
                age = now - instance["LaunchTime"]
                reason = None
                if age > max_age:
                    reason = f"running {age} since its last start"
                elif age > timedelta(minutes=idle_minutes) and _idle(instance["InstanceId"], now, idle_minutes):
                    reason = f"idle for {idle_minutes} minutes"
                if reason:
                    print(f"stopping {instance['InstanceId']}: {reason}")
                    ec2.stop_instances(InstanceIds=[instance["InstanceId"]])
                    stopped.append(instance["InstanceId"])
    return {"stopped": stopped}
