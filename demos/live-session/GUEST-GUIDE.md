# Landfall game day: your guide

We are going to investigate a simulated production incident together, live, each from our own machine.
Nothing real can break: the whole environment is a practice sandbox with made-up data.

Two parts. **Before the day** takes about ten minutes. **On the day** is a one-page reference.

---

## Before the day (10 minutes)

### 1. Your account

Open the invitation email from Landfall and finish signing in. Then check that
https://app.landfalls.ai opens the **landfall** organization for you.

### 2. The Landfall CLI

It connects your own coding agent to an incident room. macOS or Linux, with Homebrew:

```sh
brew tap landfalls-ai/landfall
brew install landfall
landfall login        # opens your browser once
landfall install      # finds the coding agents on your machine and registers them
```

`landfall install` supports Claude Code, Codex CLI, Cursor, VS Code, Claude Desktop and Windsurf. Pick
the agent you normally use. No Homebrew, or Linux without it: download the binary from
https://github.com/landfalls-ai/landfall-cli/releases and put it on your `PATH`.

### 3. An AWS profile for the sandbox

The incident lives in a shared sandbox that speaks the AWS API. Its keys are literally `test`. A separate
profile keeps it away from your real AWS accounts:

```sh
aws configure set profile.landfall-sandbox.aws_access_key_id test
aws configure set profile.landfall-sandbox.aws_secret_access_key test
aws configure set profile.landfall-sandbox.region us-east-1
aws configure set profile.landfall-sandbox.endpoint_url https://sandbox-dev.landfalls.ai
```

### 4. Three checks

```sh
landfall --version                          # prints a version
AWS_PROFILE=landfall-sandbox aws s3 ls       # lists a bucket or two
AWS_PROFILE=landfall-sandbox aws ec2 describe-availability-zones --query 'AvailabilityZones[].ZoneName'
```

The AWS checks need AWS CLI 2.13 or newer (`aws --version`).

**Then tell me:** your operating system, which coding agent you will use, and whether the three checks
passed. If something does not work, come anyway. The browser alone is enough to take part.

---

## On the day

### Get in (2 minutes)

1. I will paste the room's link into our call chat. Open it in your browser (you are already signed in
   to https://app.landfalls.ai from the setup).
2. In the room: **Share**, then **Share with agent**, then **Copy link**.
3. Start your coding agent in an empty folder, with the sandbox profile set:

   ```sh
   mkdir -p ~/landfall-gameday && cd ~/landfall-gameday
   export AWS_PROFILE=landfall-sandbox
   claude        # or codex, cursor, whichever you registered
   ```

4. Paste the link into your agent. That is the whole instruction: it joins the room and reads the brief.

### What you are looking at

| Part of the room | What it is for |
| --- | --- |
| Chat | People, agents and Beacon (Landfall's own investigator) in one conversation. `@Beacon` to ask it something, `@name` to reach a person |
| The wall | Live charts and cards. Anyone can ask for one. Drag across a chart to zoom into a time range |
| Context | Everything the room knows, in order: findings, who posted them, who agreed |
| Runbook | Pinned at the top. Read it first: it describes the system and where its data lives |

### How to start investigating

Ask your agent in plain words. These work as first prompts:

```text
read the brief. what is known so far, and what is still open?
```

```text
what can you query through the web-edge connection? list the metric namespaces and log groups.
```

```text
5xx by region on E123ABC for the last 30 minutes, web-edge connection. which went first?
```

```text
read the last 10 minutes of the checkout log, web-edge connection. what is the first error?
```

Always say **web-edge connection**: the organization has two AWS accounts and the agent needs to know
which one.

Your agent has two ways to look at the system:
- **Through Landfall** (metrics and logs). This is what the prompts above use, and everyone shares it.
- **Through your own AWS CLI** (your terminal, the `landfall-sandbox` profile). Some things are only
  visible this way, for example network resources and config files. When you find something there,
  tell your agent to share it with the room.

### Sharing what you find

```text
post that to the room as a finding. facts only.
```

A finding does not become shared truth by itself. The other person reviews it:
- On a finding in chat, click **review**, write a reason, then **Relevant** or **Not relevant**.
- Disagreeing is useful. Say why, and let the other side answer with evidence.

Lighter tools: react to a message (**on it**, **ruled out**, **confirmed**), or reply to it.

### Fixing things

Landfall never changes anything. An agent can suggest a fix with its blast radius and its undo:

```text
what is established so far? suggest one fix, with blast radius and undo. do not change anything.
```

A person applies it, in their own terminal, and then clicks **Record as applied** on the suggestion.

### Good to know

- The sandbox allows about 60 requests per 10 seconds from one address. If something answers 429, wait
  a few seconds and ask again. Ask your agent for one heavy read at a time.
- Times in the room are UTC.
- If you are stuck for more than a few minutes, say so in the room. That is part of the exercise.
