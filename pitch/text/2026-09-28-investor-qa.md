# Landfall Investor Q&A

*Text extraction of `pitch/artifacts/2026-09-28-investor-qa.html`, the snapshot of record. Same words, markdown layout; diagrams appear as their accessible descriptions. Regenerate with `python3 pitch/artifacts/extract_text.py`.*

*Partner meeting preparation*

## Landfall Investor Q&A

Every question a panel of five VC personas and two deck auditors raised across seven review rounds of the investor deck, merged and answered in the founder's voice. Answers use the same language as the deck: incidents fragment, context sharing breaks, and Landfall consolidates the incident into one war room with one admitted context. Where an answer needs a fact only the founder has, it is listed under operator inputs instead of guessed.

**148** questions answered**22** operator inputs**17** open itemsDeck: [Landfall Investor Deck](https://claude.ai/artifact/UqrBcHs3gxXi8Xs9EjQjtq) (15 core slides, 10 appendix)

#### Sections

1. The problem and the category 16

2. How it works and what ships 42

3. Competition and why Landfall wins 18

4. Market and business model 20

5. Go-to-market and design partners 15

6. Validation, traction and risks 16

7. Team and the raise 21

8. Operator inputs 22

9. Open items 17

#### How to use it

Search a word a VC used ("Claude Tag", "burn", "Opsgenie", "why not Slack") to find the answer. "Where" names the slide that answers it on screen; "verbal" means keep it for the conversation. Slide ids match the deck's numbers.

### The problem and the category

### Q001. In one sentence, what is Landfall, and what category should I file it under?

Landfall is the shared context layer for live incidents. Incidents fragment across Slack, Teams, Zoom, DMs and every responder's favorite harness, and Landfall is the one war room where every finding lands, vetted. It is not an AI SRE, not a security product and not a pager: the AI SREs hand over the first direction, and we own the multi-responder human phase after it. Landfall never approves or executes a change.

*Where: s1, s4, s9*

### Q002. 'Multiplayer AI' is YC's and Dust's phrase, and Dust and SageOx raised $55M for shared context in May. Which term is yours, and is YC's Fall 2026 request telling me incidents are not the opportunity?

Shared context for live incidents is ours; Dust and SageOx sell shared context for async work, and multiplayer AI is Dust's and YC's phrase. YC's Fall 2026 request asks that anyone on a team can drop into the same live agent session, which is the shared, live shape Landfall gives an incident. The shared-context companies, Dust, SageOx, Glen and Glean, are async and project-scoped, with nothing admitted. The live incident is the one moment a wrong shared belief costs money inside the hour, and nobody owns its shared context.

*Where: s3, s8, s20 (Appendix D), s21 (Appendix E)*

### Q003. The cover says 'layer'. Outside your own CLI and connector, which product will first write to or read the admitted context, and when?

None has yet. Any agent that can call MCP tools can join today under its own identity, and its findings are staged. The first packaged outside writer is one AI SRE input, incident.io's AI SRE or Bits AI SRE, in Q1 2027, with Beacon quiet when it is connected. After that comes moment 2, from Q4 2027: a harness reads a service's admitted findings before changing it.

*Where: s7, s18 (Appendix B), s24 (Appendix H), s22 (Appendix F)*

### Q004. Is Landfall a security product? SOC 2 is on the ask, and SOC seats sit in the TAM's upper blend, which is the CISO's budget.

No. Landfall is an operations war room. When an outage is also a security event, a security operations center analyst joins the same war room, reads the admitted context and corroborates what they can see, on the same $20 seat. We sell operations first: the $16,800 reference account and every pilot include no SOC seat, and SOC seats appear only in Appendix F's upper case. SOC 2 is the compliance audit a buyer's security review asks for, and it has nothing to do with a security operations center.

*Where: s11, s15, s22 (Appendix F)*

### Q005. An incident 'fragments along five lines', but the cover counts channels and slide 2 counts five other things. Is it one story, and is the gate a sixth line?

One list. Channels (Slack, Teams, Zoom, DMs); investigations, in private sessions in each responder's favorite harness; status, where managers interrupt responders for stale snapshots; history, where postmortems are archaeology across closed laptops; and memory, where each incident starts from zero. The cover's sentence names the first two lines in one breath. The gate is not a sixth line; it sits between them.

*Where: s1, s2*

### Q006. Which of the five lines does vetting fix, and where does an unchecked agent finding cost time today?

Line 2: an investigation runs in a private harness session, and a pasted guess reads as fact. The public evidence is in Appendix G: 61% of engineers say agents fail most on hallucination (Amplify), and Gartner expects 90% of organizations to see an AI-caused outage by 2029. Our three observed SEVs will score whether a wrong finding actually spread.

*Where: s2, s23 (Appendix G)*

### Q007. Slide 2 says each incident's memory starts from zero. Where on the solution slides is that answered?

In Grandbo, the context lake. Memory is proposed when an incident resolves, only from admitted findings, and written only after a person accepts it. So the next incident starts from what was checked instead of from zero.

*Where: s4, s5*

### Q008. What does fragmentation cost a company like mine, in one number?

About 8 people-hours per major incident and 10.8 per critical incident at companies over 250 people (incident.io), or roughly 190 to 260 people-hours a year at two a month. As a public reference point, 57% of data center and IT operators in Uptime Institute's Annual Outage Analysis 2026 said their last major outage cost over $100,000. No vendor invoices coordination cost today, so your own number comes from a day-0 baseline of your last five SEVs.

*Where: s2, s23 (Appendix G)*

### Q009. Are those people-hours the coordination cost or the whole labor bill, and how many major incidents does a 500-engineer company run a year?

They are total people-hours on an incident, not the coordination share. The report's prose says about 8 for a major incident at companies over 250 people; its chart bars read 6.9 and 7.5, and we cite the prose. No public source gives incidents per year for a 500-engineer company, or the share of hours a room removes. That is why each pilot's day-0 baseline measures the coordination share itself: status interrupts, and a wrong finding that reached other people.

*Where: s23 (Appendix G), s24 (Appendix H)*

### Q010. Tell me about the field story. Is it a quote, were harnesses in that room, is there an NDA, and can I speak to the team?

It is a paraphrase of an account from the incident-response team at a large Israeli company: one responder's change fixed production, and the postmortem could not reconstruct it. The company is unnamed by agreement with the contacts, and my record of their account includes many responders and managers and many favorite harnesses. A reference call has been requested and is not yet agreed, as Appendix G states; I confirm it before the meeting.

*Where: s2, s23 (Appendix G)*

### Q011. In that outage, would Landfall actually have known what was fixed?

Only if the responder's harness was joined and the change was marked. Joining is one CLI install. The finding their agent shared would be attributed and staged, and once the room admitted it, the postmortem headline, which takes admitted findings only, would carry it. The fix itself is on the record when the person marks it applied, because Landfall never executes a change.

*Where: s5, s18 (Appendix B)*

### Q012. Why now? Is daily agent use 37% or 81%, and how many responders actually use a harness during an incident?

Our why-now figure is JetBrains: 39% of professional developers use Claude Code at work, up from 18% in January 2026. Daily agent use runs from 37% (Stack Overflow) to 81% (Temporal, a sample of agent builders), and none of these surveys counts use during incidents. Relvy's founders see responders paste logs into Cursor, but the count in live incidents is the first thing our 15 interviews and three observed SEVs will measure, and Appendix A keeps the risk that it is rare.

*Where: s3, s17 (Appendix A), s23 (Appendix G)*

### Q013. Claude Code went from 18% to 39% in eight months, 69% of developers use a single agent, and Anthropic now puts one Claude in every Slack channel. If teams standardize on one vendor, does your best why-now statistic argue for Anthropic owning this?

39% still leaves most developers at work on something other than Claude Code, and the same JetBrains study says it is the top tool for only 31%. Stack Overflow's 69% is per person: a room of five people, each on one agent, can still span vendors. Claude Tag is one Claude per Slack channel, not a responder's local Cursor or Codex session, and a vendor selling its own agent cannot referee a rival's findings. We concede Claude-only, Slack-only shops (Appendix D), qualify partners on responders using two harness vendors, and count that share first in the interviews, because nobody has measured it.

*Where: s3, s12, s20 (Appendix D)*

### Q014. The AI SRE card shows a 2029 forecast. What actually shipped, where is the per-incident evidence, and why is AI SRE adoption a reason to buy a gate?

What shipped is Datadog's Bits AI SRE, generally available in December 2025 after tests in 2,000+ customer environments, and since June 2026 a named responder on Datadog's incident record. Gartner puts AI SRE tooling at under 5% of enterprises in 2025 and 85% by 2029. There is no per-incident statistic, so the card says what the number measures: 'AI SRE tools go mainstream'. Each AI SRE that joins a room is one more agent voice whose findings someone has to reconcile, which is why admission comes before any other agent's brief.

*Where: s3, s21 (Appendix E)*

### Q015. Reading only the headlines, can I follow the story, and why does 'shared context' appear in most of them?

The repetition is deliberate: most core headlines tie back to fragmentation, shared context or consolidation, so a four-minute skim carries one story, and the team slide's headline carries the founder's record instead. Where a headline has two halves, the second names the slide's own job, for example 'Engineering leadership buys one war room; a free CLI brings every harness in' and 'Built neutral: one shared context for every vendor's agent'.

*Where: s1 to s15*

### Q016. Earlier drafts ran long: paragraph walls, repeated passages, an all-caps pixel face, diagrams that shrank on a phone. What is the one message per slide now, and can I read it across a table or on my phone?

Fifteen core slides in the standard arc, each with one takeaway headline and one visual or number; the pilot playbook, the three builds and every method sit in ten appendices. Each passage lives once, on the slide where it is the point, in plain sentences. Headlines and the purpose line are set in IBM Plex Sans, with the pixel face kept for the wordmark and small labels. Below 720 px the solution diagram, the gate and the market map switch to narrow versions, so nothing shrinks to unreadable text or scrolls sideways.

*Where: s1 to s16*

### How it works and what ships

### Q017. Walk me through it. How does a responder's harness join, and who actually opens the room?

Each responder's favorite harness joins the war room over MCP, the standard a coding agent uses to call outside tools, through one free CLI that installs into six harnesses. Responders stay in their harness and share from it. The incident commander and the NOC shift work in the room, and managers read the brief from Claude or ChatGPT on a phone. Until terminal corroboration ships, a service owner opens the Context tab to corroborate a root cause.

*Where: s4, s19 (Appendix C)*

### Q018. What does a responder get from installing, so that the harness pulls the room in?

Their harness's next brief carries what the room admitted from every other responder's harness. On Claude Code, a hook delivers the room's updates before each prompt, and a stale-conclusion check sends the agent back once. They never paste and never open a tab.

*Where: s19 (Appendix C)*

### Q019. Where does my Slack thread go today, and what happens to Slack messages once inbound ships?

Today nothing enters the room from Slack. Slack and Teams are outbound only: the room posts updates a person approves, and real sending is off for each organization until an admin turns it on. From January 2027, messages from the bound Slack channel arrive in the room's timeline, attributed, visible to people and outside every agent's brief. A person can then stage one as a finding, and only then can it be admitted.

*Where: s4, s7, s24 (Appendix H)*

### Q020. In a SEV-1 the decision, 'roll it back', is spoken on the bridge at 03:00. How does it become admitted context, and what is Zoom doing in your diagram?

Someone types it. There is no Zoom or Meet integration, so a spoken decision reaches the record only when a person writes it into the room, as a message or as a finding the room admits, and the timeline fold carries it into the postmortem. Zoom sits in the diagram unchanged beside the room: the call stays where it is. Capturing the call is not in this round's plan.

*Where: s4, s7*

### Q021. PagerDuty pages and incident.io opens the channel. Where does Landfall enter, does it open a second channel, and who binds the channel at 03:00?

Landfall opens a room from the same alert: PagerDuty and Opsgenie are among its 12 alerting integrations, and with manual declare, a responder's own investigation, vendor status pages and heartbeats, a room can open 16 ways. Approved updates post into the incident's existing Slack channel, which an admin binds per incident today; a default channel for the organization is a step-2 build, so nobody has to bind one at 03:00. Landfall creates its own per-incident Slack channel only if you ask for one.

*Where: s19 (Appendix C), s24 (Appendix H)*

### Q022. We get forty PagerDuty pages a week. Do I get forty rooms? And in a regional failure with alerts on a dozen services, one room or twelve?

One room per PagerDuty or Opsgenie incident, with duplicate alerts folded into the open room, so PagerDuty's own grouping decides whether a regional failure is one room or twelve. Every triggered incident opens a room, as our own production shows with 161 rooms since August, most opened by our own monitoring, so a pilot scopes the pager to one rotation, and a severity floor (P2 and up) is a step-1 build. A recovery does not close the room, since closing is a person's decision, and two of our own alert rooms stayed open two days after their alerts cleared. Landfall cannot merge two open rooms yet; carrying admitted context across a merge is a build we add when a partner hits it.

*Where: s24 (Appendix H), s13*

### Q023. What is a vote in Landfall, and why does your how-it-works headline lead with 'agents vote too'?

A vote is a corroboration or a contest on a finding. Agents vote too: an agent's corroboration or contest counts as one voice, like a person's, and its stated confidence is shown and never counted. Humans carry more weight: a plain observation needs a human in the chain unless an admin has turned on autonomous mode, anything above it always does, a finding that contradicts admitted context needs an organization member, and a human override always wins. We lead with it because it is the rule the code enforces and a partner will read it there, and the benefit sits right under it: only admitted findings reach any agent's brief.

*Where: s5, s18 (Appendix B)*

### Q024. Out of the box, can agents admit a finding with no person involved, say three agents agreeing that 2 of 6 targets are unhealthy?

Not by default: a plain observation also needs a human somewhere in the chain. Autonomous mode is off until an organization admin switches it on for a room; then one more agent than the bar, two agents for an observation, can admit a plain observation on their own, under a banner everyone sees, and any member can switch it off. That also needs agents that can vote, which the CLI's default bridge mode does not give them yet. Root causes and suggested actions always need a human. The policy also holds a platform re-check path for observations, but nothing attaches the source pointer it needs yet, so it does not fire today.

*Where: s5, s18 (Appendix B)*

### Q025. Does switching on autonomous mode require a recorded reason?

No, the reason is optional, as the code says. The toggle needs an organization admin, runs under a banner everyone sees, and any member can switch it off.

*Where: s18 (Appendix B)*

### Q026. What does each kind of finding need, and can a guest's click admit a root cause?

Incident defaults: an observation needs one corroborator and a human in the chain; a root cause or a suggested action needs two corroborators, one of them an organization member. A finding that contradicts admitted context needs one more corroborator, and a member. A guest can be the human in the chain for an observation, but a root cause needs an organization member. An admin can raise any bar, never below the floor.

*Where: s5, s18 (Appendix B), s24 (Appendix H)*

### Q027. Agents vote, but whose voice is it? Which agents in a default install can vote today?

On a default install, only the people in the room. landfall install sets up bridge mode, which shares through share_with_room and has no vote tool; direct mode adds the four vetting verbs, but today the CLI uses it only as a fallback when its local queue cannot open, and Beacon casts no votes. When an agent does vote, each agent identity is one voice, and a harness corroborating over MCP counts as an agent, never as its owner's click.

*Where: s18 (Appendix B)*

### Q028. If I post an observation and my own direct-mode Claude Code corroborates it, is it admitted with nobody else involved? In autonomous mode, can my three harnesses admit my own agent's observation?

Yes to both at commit 7a132e9a, and Appendix B says so. The code excludes the author's own vote and the human behind an agent author, but a person's other agents still count as one voice each. It needs direct mode, which today is only the CLI's fallback, so a default install cannot do it, and it can never reach a root cause, which needs an organization member other than the author. The fix is one condition in admission.ts, excluding the author's own agents and counting agents per owning human in autonomous mode; whether it ships before the first demo is my decision.

*Where: s18 (Appendix B)*

### Q029. Your tool is called propose_action, and Appendix B says decisions are human-only votes. Is a suggested action a proposal?

No. A suggested action is a finding with its own bar: two corroborators, one of them an organization member, and an agent's corroboration counts as one voice. A decision, which the code calls a proposal, is settled only by human votes; on a decision, an agent's signal is shown and never counted. The deck says 'decisions' so the two names stop colliding, and Landfall never executes a suggested action.

*Where: s18 (Appendix B)*

### Q030. Can Beacon, or one hallucinating harness, pull the finding my incident commander just admitted out of every brief mid-SEV? Is there a reject button?

No. Once admitted, a finding stays admitted: removing it takes a net of two contesting voices with at least one human, the author's own retraction, or a human override, and a human override always wins. There is no separate reject button; contest, retraction and override are the paths. Removed context leaves Grandbo too and stays on the record. The author's own agents see their person's staged finding, marked staged; no other person's agent does.

*Where: s5, s18 (Appendix B)*

### Q031. What happens to an admitted finding as it ages?

A 30-minute freshness window flags admitted findings for a re-check. It is a flag, not a removal: the incident policy never demotes a finding for age, only through a contest, a retraction or an override.

*Where: s18 (Appendix B)*

### Q032. On a bridge, people fixate on the first plausible cause. What stops every harness anchoring on one wrong admitted root cause while dissent stays staged?

An admitted root cause already needed two corroborators, one of them an organization member. After that any voice can contest it; a net of two contesting voices, one of them human, removes it, and the 30-minute freshness window flags it for a re-check. Staged alternatives stay visible to every person in the room, and each pilot reports admitted findings later contested, the count that shows whether a room anchored.

*Where: s18 (Appendix B), s23 (Appendix G)*

### Q033. Doesn't a gate slow responders down in the hour when every minute costs money? What does a person see, and what happens to a card nobody clicks?

People never wait: a staged finding is visible to every person the moment it is shared, and only other agents' briefs wait. In chat it shows as a one-line notice, with the card one click away on the Context tab. A card nobody corroborates stays staged, visible to people and out of every agent's brief, and nothing expires it. Maguire's warning that coordination tooling adds cognitive cost is the bar we hold ourselves to, which is why responders stay in their harness and each pilot is measured on cost of coordination.

*Where: s18 (Appendix B), s17 (Appendix A)*

### Q034. The incident commander is the last person with a free hand. During a SEV-1, who else clicks, and where? Is there a button in Slack or the terminal?

Today the corroborate click is on the Context tab, by the incident commander or the NOC operator on shift, who is the second pair of hands for observations. A root cause takes two corroborators including a member, typically the incident commander and the responder who owns the service. Corroboration from the terminal is a step-2 build, so the first pilot may run without it. The one Slack button that exists is a vote on a decision, not a corroboration; a corroborate button in the bound channel comes after Slack inbound, outside this round's three steps.

*Where: s6, s19 (Appendix C), s24 (Appendix H)*

### Q035. Your NOC operators become the corroborating hand. Do they rubber-stamp, and does the button's 'Relevant' mean the finding is true?

Corroborating means 'I checked it', and 'Relevant' is the wrong word: renaming Relevant and Vote to Corroborate is a step-1 item before the first demo. The quorum counts voices, not titles, so the day-0 agreement names who corroborates what, and the 15-minute drill trains the NOC shift to corroborate only what it can re-check on a console. An admin can require a member for every class, and each pilot reports admitted findings later contested, which catches a rubber stamp.

*Where: s24 (Appendix H), s23 (Appendix G)*

### Q036. Does Beacon skip the gate it enforces on everyone else, and why run your own investigator if the AI SREs do that job?

Beacon casts no votes and its findings are marked as Beacon's, but at 7a132e9a they reach the room and other agents' updates at once; only a hypothesis Beacon cites in a suggested action is staged. Staging all of its findings like any agent's is a fix that ships before the deck goes out. On production Beacon runs when someone starts it; starting it on every triggered room is a deployment switch, off today. It exists so an organization with no AI SRE still gets a first direction in the room, and when a customer's AI SRE connects through the packaged input in Q1 2027, Beacon is designed to go quiet; the sale is the shared context, not Beacon.

*Where: s5, s18 (Appendix B), s24 (Appendix H)*

### Q037. Where do admitted findings go: 'every agent's brief', 'the room's brief', 'the manager brief'? Does the manager on a phone read staged or contested findings?

One brief, the one get_brief returns, carries admitted findings only for every agent; an agent also sees its own person's staged findings, marked staged. The manager brief states impact and cause only from admitted findings and lists staged ones apart as working theories, labelled not established, with what would establish each. The postmortem headline and Grandbo take admitted findings only. The gate holds findings and hypotheses; notes, widgets and shared files are conversation and reach the room at once, labelled with who sent them.

*Where: s5, s6, s18 (Appendix B)*

### Q038. Pilots start report-only. What is the exit criterion, and how does a pilot ever show the thing you sell?

The gate reports only for the first two pilot SEVs: every bar is evaluated, and every finding that would have been held is recorded for the baseline. It enforces from the third SEV, and the conversion criterion counts a headline from an enforced SEV only. Our own demo runs enforcing from the first minute. One gap closes first: production likely ignores the organization-wide Report-only setting today, because it is read outside the tenant, so that fix ships before the first pilot.

*Where: s24 (Appendix H)*

### Q039. With real sending on, does a staged finding post into my incident channel, where my whole team and Claude Tag read it?

Nothing posts on its own. Channel posts can carry unadmitted findings, so each post waits for a person's approval, and admitted-only posts are a step-2 build. Other agents' briefs, the postmortem headline and Grandbo take admitted findings only, and the manager brief states impact and cause only from admitted ones.

*Where: s19 (Appendix C), s24 (Appendix H)*

### Q040. How does Maya's Claude Code get into the room? In a SEV-1 with eight responders, who mints eight links?

Today the incident commander sends each responder a single-use link that expires in 15 minutes. Member join by URL, with the whose-agent label, is the step-2 build that blocks the first pilot SEV, Q4 2026 to January 2027. From then on members' harnesses join by URL, and the incident commander mints a 15-minute link only for each guest.

*Where: s7, s24 (Appendix H)*

### Q041. Cursor has no hooks, and a paste takes seconds. How did Omer's Cursor get the finding, and what did his agent do differently?

On its next Landfall tool call: his agent's brief carries the admitted finding, so it goes straight to the deploy instead of re-checking target health. Only Claude Code gets the room's updates pushed before each prompt; Cursor gets the stop check only, so it reads the brief on its next call. A paste reaches whoever reads that channel, unchecked; the brief reaches Omer's agent already admitted, the next time it reads the room.

*Where: s6, s19 (Appendix C)*

### Q042. Walk me through slide 6. Why did Noa leave the SEV to click, why does it show an observation when your metric counts root causes, and which two harnesses is the headline about?

Maya's Claude Code stages an observation; Noa, the incident commander, checks the console and corroborates it on the Context tab, which meets the observation bar of one corroborator and a human in the chain. Omer's Cursor carries it in its next brief, and the manager's question is answered from admitted context, with nobody interrupted. The two harnesses are the poster and the receiver, the same shape the 20-incident counter counts; a root cause would need two corroborators, one a member. Slide 6 is the moment we build toward, and its footnote says so: run internally on 28 September with Claude Code and Codex in one real alert room, both mine, so two responders is still the first pilot.

*Where: s6*

### Q043. What ships today, what comes next, and does consolidation really ship today?

It ships for harnesses: the war room with the gate on by default, six harnesses through one CLI, Beacon, Grandbo, the postmortem headline from admitted findings, and the manager brief through Claude or ChatGPT. January 2027 brings member join by URL, Slack inbound to the timeline, and the shareable status link for people without an assistant; Q1 2027 brings the Windows CLI, a signed macOS app, one AI SRE input and the Teams binding. The limits are printed beside it: live rooms so far are Claude Code only, Slack and Teams are outbound and off by default, there is no Zoom or Meet, and the macOS app is unsigned.

*Where: s7, s24 (Appendix H)*

### Q044. What are 'the three builds', and who builds what if the round is slow to close?

Step 1, before the first demo: the internal two-harness run (done 28 September), the public demo room, one approval to every channel, the Context-tab relabel, a P2 severity floor, and the dashboard checked in Claude and VS Code. Step 2, Q4 2026 to January 2027: member join by URL and the whose-agent label, which I ship myself because they block the first pilot SEV, then Slack inbound, the status link, terminal corroboration, admitted-only posts and a default channel with the founding engineer. Step 3, Q1 2027: the Windows CLI, signed Edge, one AI SRE input with Beacon quiet, the Teams binding, the SOC 2 window, and Codex and Cursor capture. If the round's first stage slips, the first pilot runs on step 1 plus my two items.

*Where: s24 (Appendix H), s7*

### Q045. Outbound Slack and Teams are listed as shipped, but real sending is off by default and the Comms tab says 'simulated'. What does a design partner see in the first demo?

Sending to Slack and Teams is real once an admin turns it on for the organization; it is off by default, and the product slide says so. Before the first demo, one approval fans out to every configured channel, and the 'simulated' copy goes with it. Teams is outbound by webhook until the Teams binding in Q1 2027.

*Where: s7, s24 (Appendix H)*

### Q046. Is attribution shipped? Can I see whose agent said what?

Attribution to the person is on every timeline event today. The visible 'whose agent, which harness' label on each card is a step-2 build and one of the two items that block the first pilot SEV.

*Where: s20 (Appendix D), s24 (Appendix H)*

### Q047. Is the whole postmortem built from admitted findings, or only the headline?

Only the headline. The rest is a deterministic fold of the timeline with no model in the loop, and there is no narrative generation today. The in-product cost-of-coordination report comes Q2 2027 at the earliest; until then we write the pilot reports by hand.

*Where: s18 (Appendix B), s24 (Appendix H)*

### Q048. Which numbers survive a repo read: 12 or 19 tools, how many adapters and alert sources, and six harnesses?

Bridge mode, the default from landfall install, has 12 tools and shares through share_with_room. Direct mode has 19: it adds the four vetting verbs, three typed posts (post_finding, note, post_widget) and record_activity, and drops share_with_room, so 12 plus 8 minus 1 is 19 at landfall-cli 8f4ecf28. The CLI installs into six harnesses, of which only Claude Code has joined a live room. There are 20 integration adapters and 12 alerting integrations, 16 trigger sources in all; the sources are the floor, and the room is the product.

*Where: s18 (Appendix B), s7*

### Q049. Which harnesses have you personally watched join a live room? Has Cursor or Codex ever been in one, even alone?

Claude Code and Codex CLI, both on 28 September in production room 160, a real alert: Claude Code staged a finding, Codex checked it independently and staged its own, and after the admission Codex's next brief listed the finding as established. Cursor has never joined a live room; the other harnesses are configured by landfall install and covered by the CLI's tool-surface tests. Both harnesses ran on my laptop under my account, so the room showed them as one agent; the whose-agent label is a step-2 item for that reason.

*Where: s7, s13, s24 (Appendix H)*

### Q050. Which AI SREs feed the gate today? How would a Bits or Resolve finding reach it?

None is connected today. Any agent the customer runs that can call MCP tools joins under its own identity, and its findings are staged like a responder's; a harness with both servers connected can carry a Bits finding the same way. The packaged input, incident.io's AI SRE or Bits AI SRE, with Beacon quiet, is step 3 in Q1 2027.

*Where: s18 (Appendix B), s24 (Appendix H)*

### Q051. You say the product is built and deployed. Can I see one screen of it, and is that image a real incident?

Slide 7 carries a cropped Context-tab image from a scripted room in our collaboration test harness, where test agents with no model stage and corroborate findings, and the caption says so. It shows one staged finding, which the tab still labels asserted, and what it needs: one corroboration and a human in the chain. The tab also still says Vote, Relevant and Main context, so the relabel ships first; then a capture from room 160, the real alert two harnesses worked on 28 September, showing the admitted finding, with names changed to roles, takes its place.

*Where: s7, s13, s24 (Appendix H)*

### Q052. What does Edge, the macOS app, capture, and what redaction runs for a Cursor or Codex user? Is Edge coming to Windows?

After a responder redeems one join link, Edge captures their Claude Code session with no further action and redacts on the laptop before anything leaves. It is macOS-only and unsigned today; signing comes in Q1 2027, and the Windows deliverable is the CLI, not Edge. Harnesses joined through the CLI share what their agent explicitly shares, plus a one-line presence note per tool call that, for a context search, carries the search words; nothing naming the working directory leaves until the responder runs landfall allow-cwd.

*Where: s19 (Appendix C), s24 (Appendix H)*

### Q053. 'Landfall never approves or executes a change.' Do you write to anything? Will it page my people or create channels in my workspace?

Landfall never approves or executes a change. Its writes each sit behind a per-organization flag that is off by default: messages you approve to Slack, Teams, Telegram, Buzz or email; a per-incident Slack channel if you ask; a page to the on-call; and a PagerDuty or Opsgenie acknowledge or resolve. Telemetry is read-only behind the credential wall: the room holds the credentials, and no agent receives them.

*Where: s19 (Appendix C)*

### Q054. Our Prometheus, Loki and Grafana sit inside our network on plain http. Can the room read them?

Not yet: the credential proxy reads telemetry over https only, so an in-network source on plain http cannot be connected, and our own stack hit exactly that on 28 September. Hosted sources and anything behind https work today, read-only behind the credential wall. Letting a private http source through behind an explicit per-connection setting, or putting it behind https, is a decision I make before the first pilot.

*Where: s24 (Appendix H), s19 (Appendix C)*

### Q055. landfall install changes my engineers' harnesses. What can the hooks block during a SEV-1, and what from the working directory can reach a room with guests in it?

No hook can block a tool call. Claude Code gets four hooks, Codex CLI two and Cursor the stop check; a matched command asks one key and times out in 30 seconds, and only its category and hints leave, never the command. Nothing naming the working directory leaves until landfall allow-cwd; beyond what the agent shares, a one-line presence note per tool call leaves too. Nobody in the room can send a command to a harness: the room sends the brief, tool results and the hooks' local checks, nothing else.

*Where: s19 (Appendix C)*

### Q056. What does a Teams-first NOC on Windows boxes get from this round?

Until step 3, the web room in any browser: the NOC shift works the room, managers read the brief from Claude or ChatGPT, and approved updates go out to Teams. The Windows CLI and the Teams binding arrive in Q1 2027 and are named on the engineering row of the use of funds. Responders running Claude Code under WSL can likely use the Linux build, untested so far, and there is no Jira, JSM or ServiceNow integration yet.

*Where: s17 (Appendix A), s24 (Appendix H), s15*

### Q057. Decode the vocabulary: a favorite harness, MCP, Beacon, Grandbo, the dashboard or canvas, Edge, a joint room, and Bits.

A favorite harness is the coding agent a responder already uses, such as Claude Code, Cursor or Codex, and MCP is the standard a coding agent uses to call outside tools. Beacon is the room's AI agent, and Grandbo is the context lake: memory written only after a human accepts it. The dashboard, which the code calls the canvas, is the room's live charts, tables and timelines, and Edge is the macOS app. There is one kind of room, the war room, and 'Bits AI SRE' is the one name we use for Datadog's agent. NOC, SOC, SEV, SRE and MTTR are decoded at first use.

*Where: s2 to s5, s11, s12, s19 (Appendix C), s22 (Appendix F), s23 (Appendix G)*

### Q058. How many names does one state have? Is a claim a finding, is corroborate the same as admit, and is a finding staged before or after it is shared?

A finding and a claim are one object: finding is the deck's word, and claim survives only in code identifiers. A finding is shared into the room, then staged until enough voices corroborate it; admitted is the state, and corroborate is the verb for the click. The organization pays for the shared context, the set of admitted findings, and 'admit directly' is reserved for an admin's audited override with a recorded reason.

*Where: s5, s18 (Appendix B)*

### Competition and why Landfall wins

### Q059. Why does Landfall win? What is actually different, and is it one feature or four?

Built neutral: we have no telemetry, paging or model vendor to protect, and Landfall never approves or executes a change. Every responder's harness joins one attributed room. A gate sits before any other agent's context, and the postmortem headline and Grandbo are built only from admitted findings: one mechanism applied at three points. And we are complementary to the AI SREs: they give the first direction, and we own the multi-responder phase after it.

*Where: s9, s20 (Appendix D)*

### Q060. 'Only Landfall vets findings across vendors.' Kosmos has a person confirm root causes, NOFire has a person approve knowledge items, Datadog labels its own hypotheses. What does 'only' cover, and can you prove you were first?

Each of those vets its own agent's output, after the fact. None holds one vendor's agent's finding back from another vendor's agent during the incident, and that is all the headline claims. incident.io, Rootly and PagerDuty post any harness's finding straight into one channel, unstaged. We claim 'only here in this table, September 2026', not 'first'.

*Where: s8, s20 (Appendix D), s21 (Appendix E)*

### Q061. The gate is copyable in a quarter. Is it a feature or a company, and what compounds today?

Any one vendor can copy the state machine for its own agent in a quarter. What it cannot copy is the neutral seat, because a vendor selling its own AI SRE cannot referee a rival's findings, and the attributed record builds where no vendor holds it. Nothing compounds yet: one finding has been admitted on production, on 28 September, and the corroborating account was mine. The counter is named: by Q4 2027, 20 incidents where two harnesses shared one admitted root cause, and admitted findings in four customer postmortems; if both read zero, the seat is a feature and we will say that too.

*Where: s20 (Appendix D), s13*

### Q062. incident.io's remote MCP already takes any harness under a person's OAuth. What stops incident.io or Datadog adding a review state next quarter?

Nothing stops them gating their own record, and where the record already lives in incident.io, Rootly, FireHydrant or Datadog, we do not sell first. incident.io's MCP posts under a person's OAuth or an API key, unstaged: nothing marks the post as an agent's finding, holds it, or keeps it out of the next agent's context. Datadog adding a review state on third-party posts by mid-2027 is our planning case, not something Datadog said, and it would cover Datadog-centric shops. Their MCP servers are inputs to the room.

*Where: s20 (Appendix D), s21 (Appendix E)*

### Q063. Claude Tag's headline example is an incident, it runs live in the channel, and it keeps memory. Why isn't that the answer, and what is left if Anthropic mirrors a local session into Tag?

Claude Tag is one Claude per Slack channel, live, with channel memory it saves on its own, nothing staged or admitted, and Slack only; that is why our map puts it with the channels. It is not a responder's local Cursor or Codex session, it does not bridge Teams, and it does not gate admission. If Anthropic mirrors local sessions into Tag, Slack-only, Claude-only shops go to it, which Appendix D already concedes; our beachhead is multi-vendor estates.

*Where: s8, s20 (Appendix D), s21 (Appendix E)*

### Q064. Glen, from YC's Summer 2026 batch, already pulls Claude Code, Codex and Cursor sessions plus Slack and calls. Why is it not your comparison, and what stops an incident mode by Demo Day?

Nothing stops Glen trying, which is why it is in Appendix D's threats; our own research puts an incident mode within two quarters. Glen pools sessions for async work and is not built for incidents: no staging and no live room. An incident mode would still need staging and admission live in a SEV, incident triggers from the pager, and a record the postmortem folds; all of that ships in Landfall's code today, though no production SEV has admitted a finding yet. On the map it reads 'Glen (YC)', first in the async box and apart from Glean, which is enterprise search.

*Where: s8, s9, s20 (Appendix D), s13*

### Q065. NOFire says Claude and Cursor read the same investigation. Why is it with the AI SREs and not beside you?

NOFire ($2.5M seed) lets Claude and Cursor read one investigation, unattributed, and has a person approve knowledge items when the investigation closes. That gate sits at close, on its own agent's output, after the shared context has already absorbed every theory. It has no per-responder attribution and no staged admission of another agent's finding.

*Where: s8, s21 (Appendix E)*

### Q066. Kosmos sells human-confirmed root cause, 'without the war room'. What is your one-line answer, and is it really async?

Kosmos ($5M) has a person confirm a support case's root cause after the fact, with no live room and no harnesses, for support-to-engineering escalations; that is why it sits with the AI SREs on our map. When the case is a SEV, a room exists whether or not anyone opens a tool, and a Kosmos finding would land in it staged like any agent's. 'Async, nothing admitted' describes Dust, SageOx, Glen and Glean, not Kosmos.

*Where: s8, s21 (Appendix E)*

### Q067. Dust has 240% net revenue retention, Datadog on its cap table and the same VP Engineering as buyer. Why is the buyer different, and are Dust's organizations in your beachhead?

Same buyer, different object. Dust sells shared context across functions for knowledge work; it does not hold a room opened by a page and closed by a postmortem, a responder's harness session, a staged state, or a headline from admitted findings. A Dust or SageOx incident mode would be a Slack agent in the channel, which Appendix D plans for in 2027, and Dust-only, Slack-only shops sit outside our beachhead. Datadog plus Dust is the combination we watch.

*Where: s20 (Appendix D), s21 (Appendix E)*

### Q068. Slack runs Agentforce incident assessment and a Slackbot MCP client, and Atlassian's Rovo MCP carries JSM incident tools. Both are unconflicted. Why are they not the neutral seat?

Both are on the map and in Appendix E. Neither holds a responder's harness session or stages a finding, and each keeps its record inside its own product, the channel or the ticket. Either could add a review state to its own channel, which would cover a single-channel shop, the same concession we make to a Claude-only Slack shop.

*Where: s8, s21 (Appendix E)*

### Q069. Cursor shipped Projects with shared memory, and a Codex request asks for shared agent context. If each harness vendor ships team context, what is left in a Cursor or Codex shop?

Each stays within one vendor and works async, with no incident trigger and no gate. Our seat is across vendors, and a Cursor-only shop is the same concession as a Claude-only shop. Appendix A names the risk that a harness vendor absorbs the layer: each gates at most its own agent.

*Where: s17 (Appendix A), s21 (Appendix E)*

### Q070. Resolve pitches fewer people in war rooms, and Azure SRE Agent ran 35,000+ incidents. If the AI SREs win, doesn't the phase you own shrink?

It is a named risk in Appendix A. Gartner's mandatory feature for AI SRE is humans in the loop, and every incumbent is adding agents to the room while keeping the humans, so the voices someone has to reconcile grow. If the median SEV has one responder, the room is a feature, which is why the observed SEVs and the pilots count responders and harnesses per SEV.

*Where: s17 (Appendix A)*

### Q071. 'Complementary to the AI SREs' sounds like being a feature. Why is it a position, when Gartner lists incident.io, Rootly and PagerDuty as AI SRE vendors too?

The AI SREs hand over the first direction; Landfall owns the multi-responder phase after it. Every AI SRE sold adds one more agent whose findings must be reconciled with the humans' and with each other's, and none of them referees a rival's. incident.io, Rootly and PagerDuty sell AI SREs too, among Gartner's 41 representative vendors, and each is one more agent whose findings are staged, which is why incident.io's AI SRE or Bits AI SRE can be our first packaged input.

*Where: s8, s9, s24 (Appendix H)*

### Q072. 'A neutral war room referees every vendor's agent.' Which vendors' agents has it refereed so far?

None across vendors yet: live rooms have used Claude Code only, and no AI SRE is connected. So the headline states the design, not a record: 'Built neutral: one shared context for every vendor's agent'. The voices decide what is admitted, a human override always wins, and Landfall itself never approves or executes a change.

*Where: s9, s18 (Appendix B)*

### Q073. Is it really six markets? Why is memory infrastructure on your map, and is Grandbo built on mem0, Letta or Zep?

Memory infrastructure is labelled a component: it reaches the incident only through a room. Grandbo's store is pluggable, Postgres by default with a Zep Cloud backend coded and not yet run live, so mem0 or Letta would be one more adapter. What we defend is what enters it: memory is proposed when an incident resolves, only from admitted findings, written only after a person accepts, and downgraded when its source finding loses admission.

*Where: s8*

### Q074. Where are Oasis and AWS DevOps Agent, and does Gartner list 40, 41 or 45 AI SRE vendors?

41, counted from Table 3 of the licensed reprint of Gartner's January 2026 guide; Appendix E names AWS DevOps Agent and Azure SRE Agent among them. Oasis left the map because its funding is unverified and it is not incident-scoped.

*Where: s21 (Appendix E), s8*

### Q075. Your leading prospect is building its own tool, and monday.com and Wix built theirs. Why would anyone buy rather than build?

Appendix A names the risk: monday.com's Uzile, Wix's AirBot, and our leading prospect, the field-story team. None spans six harnesses with staged findings, attribution and memory a person accepted, and an internal build tends to stop at one company's harness and one channel. The first pilot we are working toward is with that team, scoped to one division, and nothing is signed; its conversion would show that a team that started building would rather buy the gate than maintain one.

*Where: s17 (Appendix A), s12, s13*

### Q076. Do you sell to PagerDuty shops or not?

Yes. PagerDuty and Opsgenie estates are the beachhead, because PagerDuty holds the page, not the record, and we run beside it, read-only. We do not sell first where the record already lives in incident.io, Rootly, FireHydrant or Datadog Incident Management, which is exactly what Appendix F nets out.

*Where: s20 (Appendix D), s22 (Appendix F)*

### Market and business model

### Q077. Which number should I remember from the market slide?

$100M a year at 3,500 to 6,000 organizations beside the pager, worked out from our list prices; that is a tenth to a sixth of the 37,000 organizations in the SAM. The bars under it show a $1.1B to $1.8B TAM, a $0.62B to $1.05B SAM and a $252M to $483M beachhead.

*Where: s10*

### Q078. How do you get to 65,000 organizations, when your own research calls PagerDuty's 35,000 free and paid accounts the best public ceiling?

65,000 is the midpoint of an estimated 50,000 to 80,000 organizations with a real on-call rotation: PagerDuty's 35,000 free and paid, Datadog's 33,400, and the undisclosed Atlassian, Grafana and Splunk bases, with the overlap not measured. Because it is an estimate, it is out of the headline, and Appendix F prints the PagerDuty-only case at $0.59B to $1.0B.

*Where: s10, s22 (Appendix F)*

### Q079. Slide 11 prices the account at $16,800, but the TAM runs to $28.4k. Which is your price, and why price every organization with a 15-person NOC when PagerDuty's free plan stops at five users?

$16,800 is what we can invoice today: 45 responder seats at $20 a month plus the $6,000 platform tier. The $28.4k blend is the upper case: it adds 100 to 150 viewer seats after the status link ships and SOC seats for the roughly 20% of organizations with a SOC, with a $25.7k midpoint. Every organization is priced with the reference account's NOC, a share nobody has measured, so Appendix F also prints the case without one: 30 seats plus the $6,000 tier, $13,200, a $0.86B TAM. The smallest team pays the ten-seat minimum, $5,400.

*Where: s10, s11, s22 (Appendix F)*

### Q080. Does the arithmetic reproduce? 17,000 at $28.4k is not $485M, and the low end of the blend computes to $23.0k.

The inputs were right, and two products were misprinted. Slide 10 and Appendix F now print $483M, a $23.0k low end and a $25.7k midpoint, and the year-3 and year-5 lines moved by less than 2%.

*Where: s10, s22 (Appendix F)*

### Q081. Where is the build-up of the $1.0B to $1.5B coordination spend, and why is your TAM bigger than what the market pays for coordination today? Whose budget pays for the layer?

It is an estimate: PagerDuty's $501M ARR is filed, while the attach at Datadog, Atlassian, incident.io, Rootly and the rest is undisclosed, so it sits in Appendix F as a labelled ring, not a headline. The layer sits beside the pager, not above it. The money is the coordination time a rotation already spends, about 8 people-hours per major incident at companies over 250 people, which each pilot's day-0 baseline prices. The blend includes viewer and SOC seats, and responder seats alone are the floor.

*Where: s22 (Appendix F), s10*

### Q082. Your only filed anchor is PagerDuty's $501M, from a vendor growing 1% a year. Is that your ceiling?

It is one vendor's revenue, not our ceiling, which is why it moved to Appendix F. What PagerDuty shows is the pricing shape, from seats toward platform fees of $2,800 to $48,000 a year, which is why our platform fee starts on day one. Our ceiling argument is the $100M line at 3,500 to 6,000 organizations, and past it, moment 2.

*Where: s22 (Appendix F), s21 (Appendix E), s10*

### Q083. The beachhead is 'the harness-heavy half' of the SAM. What measured the half, and why would an organization's share equal a developer's?

Nothing measured it: the half is an assumption, and Appendix F labels it one. As a unit proxy, if organizations matched developer rates, 37% (Stack Overflow) to 39% (JetBrains), the beachhead would be about 11,100 to 13,300 organizations and $186M to $378M, printed beside the headline range. An organization counts once enough of its responders run a harness, which is why partners qualify on responders using two vendors and the interviews will count it.

*Where: s22 (Appendix F)*

### Q084. Walk me through the SAM and the netting. Are ServiceNow and JSM shops 'homeless', does 'Datadog shops' mean all 33,400, and is your beachhead 18,500 or 15,000 to 17,000?

The SAM is a geography cut only: 57%, North America plus the UK, Ireland, Australia, New Zealand and Israel, about 37,000 organizations; how many run two chat estates is not measured. The beachhead is the harness-heavy half, about 18,500, netted of incident.io, Rootly, FireHydrant and Datadog Incident Management shops to 15,000 to 17,000. 'Datadog shops' means Incident Management users, a count Datadog does not disclose; netting all Datadog customers would take out about 19,000 organizations. ServiceNow and JSM shops stay in: they hold the ticket, and we run beside it, with no integration yet.

*Where: s22 (Appendix F), s10*

### Q085. What share is credible in years 3 and 5, on which calendar, and what gets you from the seed's 8 to 12 customers to there?

Year 3 is 2029: 25 to 150 customers at the $25.7k midpoint, $0.6M to $3.9M. Year 5 is 2031: 200 to 550 customers, about 1 to 3.5% of the beachhead, $5.1M to $14.2M, or $3.4M to $9.2M at the $16,800 reference price. The low end is founder-led selling plus one go-to-market hire; the high end needs the free CLI producing rooms we never sold.

*Where: s22 (Appendix F)*

### Q086. Past $100M, is this an incident seat product or the admitted-context layer every agent checks before it acts? What is moment 2, and what does it cost?

The layer. Seats and the platform fee carry the business through the beachhead. Moment 2, from Q4 2027, is the change review: a harness reads a service's admitted findings before changing it; moment 3 is every vendor's agent reading the same admitted record. Moment 2 has no price yet, and its first measurable is a design partner's harness reading the shared context outside an incident, counted.

*Where: s10, s22 (Appendix F)*

### Q087. Is the responder free or $20 a month? What does a guest get, and why pay for the 45th responder when guests join free?

Guests join free; the organization pays $20 per responder seat a month, with a ten-seat minimum. A guest joins one room from their favorite harness and can corroborate an observation, but a root cause needs an organization member. So responders whose root causes must reach admission and Grandbo need member seats.

*Where: s11, s24 (Appendix H)*

### Q088. Is '$16,800' revenue or list-price contract value, are the NOC operators inside the 45 seats, and how are the fee tiers set?

It is the reference account's annual price at list: 45 responder seats, 30 engineers on rotation plus a 15-person NOC, at $20 a month is $10,800, plus the $6,000 platform tier. The platform fee runs from $3,000 to $12,000 by seat count, and the exact bands are mine to set. A pilot converts at about $9k and reaches the 45-seat account by month 6, so first-year billing is lower.

*Where: s11, s22 (Appendix F), s24 (Appendix H)*

### Q089. Is the admission gate free, or behind the platform fee?

The gate is on at every tier, for every organization. The platform fee is the organization contract, invoiced annually by hand, with no metering built or planned this round. It starts on day one because FireHydrant's $88.7M exit shows where responder-only pricing ends.

*Where: s24 (Appendix H), s17 (Appendix A)*

### Q090. Can you sell viewer seats today, and why would anyone pay $3 to $5 a viewer for status that incident.io includes?

Not yet: the web app has a viewer role an admin can invite, but today a viewer counts as an organization member for corroboration, and the shareable status link for people without an account ships in January 2027. Until then a manager reads the brief through Claude or ChatGPT as an organization member, counted in the seat minimum and free during a pilot. The viewer seat prices a brief built from admitted findings only, and the fact that nobody interrupted a responder to write it; status pages alone are table stakes, and the first price test is the first pilot's day-30 review.

*Where: s11, s7*

### Q091. Your full blend lands near PagerDuty's roughly $32k average customer. Why would a VP Engineering pay the price of the pager for this?

They do not on day one: the shipped product prices the reference account at $16,800, and PagerDuty's average of about $32k a year is reached only with viewer and SOC seats no prospect has priced yet. The budget is the coordination time a rotation already spends, priced in each partner's own day-0 baseline.

*Where: s11, s23 (Appendix G)*

### Q092. You price per human seat while your value grows with agents. If the median SEV becomes two people plus four agents, does revenue per account fall?

Buyers budget for responders today, and an agent is never a paid seat, so using more agents never costs more. A room of two people and four agents still needs an organization member for every admitted root cause, so seats follow the people who carry the weight in admission, and the platform fee does not shrink with the room. If pilots show fewer people per SEV, the lever is a per-room or per-admitted-finding meter beside the seat, which is not built and which we will test, not promise.

*Where: s11, verbal*

### Q093. What does one Beacon run cost you, how many rooms does a 45-seat rotation open a month, and what is gross margin?

Not measured yet. Datadog charges $25 to $30 for a Bits investigation; that is a price, not our cost. Our own production gives the volume side: 161 rooms since August, most opened by our own monitoring with no severity floor. Our model cost per Beacon run is measured in October, and gross margin waits on it; the pager scoped to one rotation with a P2 floor, and Beacon going quiet once a customer's AI SRE connects, bound it. Break-even rooms per month go into Appendix I once the October number exists.

*Where: s25 (Appendix I), s13, s24 (Appendix H)*

### Q094. A free 90-day pilot, about five months to paid at $9k, and founder-led selling: how does that pay back, and does the 24-month price lock block expansion proof before the seed?

Until the go-to-market hire, who joins before the seed, the sales cost is my time, Israel first, with a 30-minute baseline and one rotation per pilot. Payback needs the gross margin we measure in October, so we do not quote it yet. Pilot accounts are not our expansion proof, and whether the lock covers only the seat price, leaving seat count free to grow, is mine to confirm.

*Where: s14, s24 (Appendix H), s25 (Appendix I)*

### Q095. The pilot converts at about $9k on 25 seats, and the reference account is $16,800. Where does the gap close?

The pilot is one rotation plus one NOC shift, about 25 seats, and converts at about $9k. It grows to the 45-seat reference account by month 6, as the second rotation and the full NOC join. That is why the seed line reads $72k to $200k ARR on year-one prices for 8 to 12 organizations.

*Where: s24 (Appendix H), s25 (Appendix I)*

### Q096. How does the blend reach $34k to $39k for an account with a SOC?

A 30-seat SOC at $240 a seat adds $7,200, for the roughly 20% of organizations with a SOC, and takes the account past 74 seats into the $12,000 tier. With 100 to 150 viewer seats, that account reaches $34k to $39k. Weighted across organizations, the blend is $23.0k to $28.4k.

*Where: s22 (Appendix F)*

### Go-to-market and design partners

### Q097. Who buys, who signs, and whose budget pays the $16,800: one shared context or one war room?

Engineering leadership signs: a VP Engineering or Head of Platform who can sponsor a free, read-only pilot. The NOC director is the daily user, not the budget, and the incident commander is the champion. The organization pays for one shared context, and the war room is where it lives. The title that signs at the two prospects in conversation narrows it to one.

*Where: s12, s11, s13*

### Q098. What is the design-partner profile, how many Israeli companies fit it, and is pilot 1 inside it?

300 to 700 engineers, a 24/7 NOC and responders on two harness vendors, Israel first. Public counts only bound it: IVC lists 9,326 active Israeli high-tech companies, and our sizing puts about 1,000 to 1,400 Israeli organizations at 50-plus engineers with an on-call rotation, a low-confidence estimate; the three-way cut is not measured. The first pilot we are working toward is the field-story account, scoped as one division, one rotation plus one NOC shift, and nothing is signed.

*Where: s12, s13, s22 (Appendix F)*

### Q099. What does the pilot look like for my NOC lead, and what converts it at day 90? Who decides, and is it agreed up front?

A free 90-day pilot on one rotation plus one NOC shift, about 25 seats, with read-only telemetry, a 24-month price lock and a say in their integration roadmap. An admin connects the pager and telemetry, which must be reachable over https today, and turns on Slack sending; two responders run brew install landfalls-ai/landfall/landfall, and the NOC shift runs a 15-minute corroborate drill. It converts on criteria agreed at day 0: two incidents a month ran in the room, a postmortem came from its record, status interrupts fell, and an enforced SEV has a headline from admitted findings. The champion counts interrupts in their own Slack, and we report by hand at days 0, 30 and 90.

*Where: s24 (Appendix H)*

### Q100. Does the first pilot SEV fall inside your next 90 days, on which build, and how can a 90-day pilot convert inside them?

The pilot starts inside the 90 days from a day-0 baseline. Its first SEV runs once member join by URL and the whose-agent label ship, Q4 2026 to January 2027, so it may land just after the window. It converts at its own day 90, in Q1 2027 at the earliest, and each conversion counts toward the 8 to 12 paying organizations the seed needs.

*Where: s13, s24 (Appendix H), s25 (Appendix I)*

### Q101. When does the cost-of-coordination report exist, and which metric gates conversion?

By hand for every pilot this round: the day-0 baseline from the last five SEVs, a day-30 report from the room's record, and the day-90 conversion report. The in-product report follows step 3, Q2 2027 at the earliest. Cost of coordination is the headline metric that gates conversion; findings staged then admitted per incident is the leading indicator.

*Where: s24 (Appendix H), s23 (Appendix G)*

### Q102. 'Entry through the harness': what exactly is being counted, and what is the install curve so far?

The test is rooms with two or more harnesses at organizations we never pitched, the sign that the free, MIT-licensed CLI spreads without us. There is no adoption to claim yet: CLI v0.8.11 on Homebrew, 25 releases, 28 downloads and 0 stars on 27 September 2026, and no install telemetry. Today the entry point is founder-led selling to engineering leadership; the curve starts with the public demo room.

*Where: s12, s23 (Appendix G)*

### Q103. Can I join a demo room from my terminal tonight, are the directory listings live, and what can I forward to a NOC lead now?

Not yet. Join links are single-use, expire in 15 minutes and need an organization, so the public demo room is a step-1 build, and the listings (Claude Connectors Directory, MCP Registry, cursor.directory, Smithery, Glama) follow it, each targeting 25 activations in 60 days with no conversion assumed. Today I can send the field story and the baseline script; in October, the demo-room code and a 60-second clip.

*Where: s23 (Appendix G), s24 (Appendix H), s25 (Appendix I)*

### Q104. How does an organization you never pitched open its first room, and what can a responder do with the CLI before the organization buys?

Today a guest joins a room they are invited to for free, and an organization opens its own rooms on the Team plan. The public demo room is where an unpitched team will try it from the terminal. Whether an organization's first rooms are free is an open pricing decision; until it is made, the honest reading of the test is installs by harness at organizations we never pitched.

*Where: s12, s11*

### Q105. Why are 100 Opsgenie shops on your outbound list, when they are shopping for a pager and you are not one?

Every Opsgenie shop re-chooses its incident stack before the 5 April 2027 shutdown, and we run beside whichever pager it picks, read-only. The bar is one pilot candidate from 100 messages. It is a test that sits in Appendix H, not a line in the 90-day box.

*Where: s24 (Appendix H)*

### Q106. Your pipeline is exactly the four names the milestone needs, and the leading prospect is building its own tool. Where do organizations five through twelve come from, and how many first meetings do you run a month?

From founder-led outreach to the slide-12 profile, a researched list of Israeli companies with 300 to 700 engineers and a 24/7 NOC, the Reversim (30 November to 1 December) and DevOpsDays Tel Aviv (22 December) rooms this quarter, the Opsgenie test and the directory listings. The number of qualified targets, and first meetings booked a month, I bring to the meeting.

*Where: s13, s23 (Appendix G)*

### Q107. This looks like an enterprise sale with a small-business contract. How many pilots can one founder run, and who sells the next six to ten?

The pilot is built to be light: a 30-minute baseline, two installs, a 15-minute drill and reports by hand at days 0, 30 and 90, which is how one founder runs the four partners this round targets. I sell until the go-to-market hire joins, before the seed; that hire then takes the design-partner motion to the seed milestone of 8 to 12 paying organizations. Rooms with two or more harnesses at organizations we never pitched are the metric that has to make each pilot cheaper.

*Where: s14, s15, s24 (Appendix H)*

### Q108. Who approves a third-party MCP server and prompt hooks at a 300 to 700 engineer company, and how long did that take at your prospects?

In the pilot, the Head of Platform signs it off in week 1. landfall install registers the MCP server per harness, and the hooks come from a separate command, landfall hooks install, which has a dry run, so a security review can approve the server first and the hooks later. Neither prospect has run a pilot, so I have no review timing to report yet.

*Where: s19 (Appendix C), s24 (Appendix H)*

### Q109. What does a fintech's security reviewer get to say yes to before Q1 2027?

Hosted on AWS, telemetry read-only behind the credential wall, no Slack history read, Edge redacting on the laptop, and subprocessors named on request. Self-hosting through our Helm chart, brought up to date, runs once on our own account before any fintech pilot, the SOC 2 Type 1 auditor is engaged from the round's first stage with a Q1 2027 window, and SSO is not yet tested against a real enterprise identity provider. So pilots 1 and 2, the anonymized account and an adtech or gaming shop, run hosted before SOC 2, and fintech pilots follow.

*Where: s19 (Appendix C), s17 (Appendix A)*

### Q110. Which US segment, through which channel, and when is the first US reference due?

The same profile, 300 to 700 engineers with a NOC, reached through our design partners' US customers and the harness directories. A US co-investor is sought, and the first US reference is a seed milestone. I run it until the go-to-market hire.

*Where: s25 (Appendix I)*

### Q111. Are the StatsCraft and DevOpsDays Tel Aviv organizers already advisors?

No. None is signed, and advisors are named once signed.

*Where: s17 (Appendix A)*

### Validation, traction and risks

### Q112. Has the two-harness moment ever happened, even internally? It needs no customer, only two laptops. Why is slide 6 still a storyboard?

Internally, once. On 28 September Claude Code and Codex CLI joined production room 160, a real alert. Claude Code staged a host-stall finding, Codex checked it independently and staged its own, and a second org account corroborated the first on the Context tab, which admitted it: the first admission on production. Codex's next brief listed it as established, with no copy and paste. It proves the plumbing, not trust: both harnesses and both accounts were mine, and my own jhonny account's vote was correctly excluded as the owner. Two people on two machines is the first pilot, and the 60-second clip Appendix I promises for October is recorded from it.

*Where: s6, s13, s24 (Appendix H), s25 (Appendix I)*

### Q113. 'Running our own incidents': how many incidents, how many people in the largest room, how many findings staged, admitted and contested, and since when?

Counted read-only on 28 September: 161 incident rooms opened on production since August, most by our own monitoring, and until that day none had a staged finding, an admission or a harness join. That day a Claude Code session joined room 160, a real OtelCollectorInternalDown alert still open, and staged one finding: a host-wide stall on 26 September from about 02:09 to 03:20 UTC, traced from CloudWatch Logs. Codex joined the same room later that day, and the finding was admitted after a second org account corroborated it, the first admission on production. People per room is not in that count, and with one founder most rooms had one human, which is why the proof with several responders is the first pilot.

*Where: s13, s23 (Appendix G)*

### Q114. What happened on 28 September, and what did it show you?

A Claude Code session joined room 160 on production, a real OtelCollectorInternalDown alert still open, and traced a host-wide stall on 26 September from CloudWatch Logs: Prometheus rule evaluation timing out at 02:06:56 UTC, the collector's exporter losing scrapes at 02:08:52, log shipping 72 minutes late, recovery at 03:21, and the alert delivered at 03:25:54, after recovery. It staged that as one finding, the first real incident worked from a harness, then Codex checked it independently from the same logs and staged a confirmation. My own account's vote does not count on my own agent's finding, so a second org account corroborated it, and it was admitted; Codex's next brief showed it as established. It also showed two gaps: the room cannot read our own Prometheus, Loki and Grafana, which are connected over http while the proxy allows only https, and rooms 159 and 160 stayed open two days after their alerts cleared, because a recovery does not close a room. The run also showed three product gaps: two harnesses on one laptop appear as one agent, the brief does not say who corroborated a finding (Codex guessed wrong), and the web sign-in page for the CLI approves for whoever is signed in to that browser window without asking.

*Where: s13, s6, s7, s24 (Appendix H)*

### Q115. You built a web app, API, Go CLI, macOS app and six harness installs before one structured interview. How many responders have you talked to, and what did anyone tell you that changed the product?

There is no first-party interview data yet, and Appendix G says so; none of the 15 structured interviews has run. The discovery came from building esh's NOC and incident management from zero, running NOC operations at PayK, and the field-story team. The 15 interviews measure what no survey counts, harness use during live incidents, and they start now, alongside the observed SEVs and the first pilot, not after the money. My informal count of conversations, and the one product decision they changed with its before and after, are founder data I bring to the meeting.

*Where: s13, s14, s23 (Appendix G)*

### Q116. Your two prospects in conversation: what did they tell you, do they run two harness vendors, and how many responders had a harness open in their last SEV?

Nothing countable yet. Running two harness vendors is the slide-12 qualifier, and I confirm it on each call; it decides which prospect pilots first, because a shop on one vendor cannot produce the harness metric the seed rests on. I will ask both how many responders had a harness open in their last SEV, and from how many vendors, and bring it to the meeting as 'last SEVs: N harnesses from K vendors'.

*Where: s13, s12*

### Q117. What result in the next 90 days would change your plan, and ninety days from when?

The cover is dated September 2026, so the 90 days run to December 2026. The pass mark is two of three observed SEVs showing an agent finding nobody posted; it is ours to hold, and slide 13 does not print it. If the 15 interviews, none run yet, score private agent sessions under 1.5 on the 0-to-3 rubric, channel consolidation becomes the lead and harness joins the expansion until the market catches up.

*Where: s1, s13, verbal*

### Q118. Your field story validates the record, not the gate. Has any buyer told you a wrong agent finding became everyone's context, and how can a SEV where Landfall is not installed prove anything about the gate?

Not yet, and the deck says so. The observed SEVs produce evidence for the problem, since Landfall is not installed there, and whether a wrong finding spread is a scored question in them and in the interviews. Evidence for the gate itself comes from the first pilot's enforced SEVs: findings staged then admitted, and admitted findings later contested.

*Where: s13, s23 (Appendix G)*

### Q119. Landfall went down on 24 August, 5 September and 8 September. How long each time, did you run them in your own room, and what changed?

Three production incidents: a rate-limit storm on 24 August, a deploy that stalled the app server on 5 September, and a crash loop of about 30 hours from 8 September after a dependency mismatch, fixed in PRs #2198 and #2199. Since then rollouts are staged and the dependency fault is fixed. The first two durations, uptime since 8 September, and whether any ran in a Landfall room are facts I bring to the meeting.

*Where: s17 (Appendix A)*

### Q120. When an AWS region outage is my SEV-1, are you down with me? What availability will you sign, and who is on call for Landfall during my SEV-1?

Production runs in one AWS region, us-east-1, on one application host with managed Postgres, so a us-east-1 outage can take the room down with you. No hook can block a tool call, so the pager, the channel and the harnesses keep working, and the record has a gap. The pilot availability target, and whether the round pays for a second region, are mine to state before the meeting; the founding engineer, who joins once the round starts closing, becomes second on call. incident.io offers Opsgenie shops a 99.99% uptime SLA in writing, so we expect to be asked.

*Where: s17 (Appendix A), verbal*

### Q121. The room adds a place to look. Isn't it the sixth fragment Maguire warned about, when a practitioner says a separate interface is '95% not going to happen'?

That is the second risk in Appendix A. Responders stay in their harness; only the incident commander and the NOC shift open the room, and managers read the brief from their own assistant. The comment was about being forced into a vendor's own interface, which is why the CLI and MCP tools are the product for responders. Each pilot is measured on cost of coordination, which catches it if we are wrong.

*Where: s17 (Appendix A), s23 (Appendix G)*

### Q122. Pasting into Slack is faster, and Slack response is free at incident.io. What happens when a responder types 'confirmed' in Slack instead of clicking?

The finding stays staged: Slack text does not enter the room today, and the postmortem headline has no admitted root cause. Sharing needs no room, corroborating takes one click, and admission depends on the class bar. The pilot's leading indicator, findings staged then admitted per incident, shows whether responders take the click; if they do not, the gate is the wrong shape and we will say so.

*Where: s17 (Appendix A)*

### Q123. If a buyer has few harnesses and nothing enters from Slack, isn't the room just a fourth channel? What do they buy?

A smaller sale, and we say so: one attributed timeline, Beacon's findings, a room opened from the pager, status without interrupting a responder, and a postmortem headline from admitted findings. That is why design partners qualify on responders using two harness vendors.

*Where: s17 (Appendix A), s12*

### Q124. What could break it? Which risks do you name first?

Appendix A lists ten: harness use in live incidents may be rare; the room adds a place to look; pasting into Slack is faster; a platform or harness vendor absorbs the layer; AI SREs shrink the room; Teams shops run Windows and NOCs run tickets; large accounts build in-house; Landfall goes down mid-incident; a solo founder; and price and audit. Each row carries its answer and, where one exists, the count that would show it happening.

*Where: s17 (Appendix A)*

### Q125. Why do I learn so late that there is no first-party data and no signed partner?

Slide 13 states it: 'built and deployed, pre-revenue' in the headline, and two prospects in conversation, two queued and none signed in the Today box. The cover carries purpose and contact, and the honest state lives once, on the traction slide, with the detail in Appendix G.

*Where: s13, s23 (Appendix G)*

### Q126. What will you report by pilot day 90?

Installs by harness; rooms with two or more harnesses; findings staged then admitted; admitted findings later contested, the rubber-stamp check; status interrupts against the baseline; and the share of teams on two or more harness vendors.

*Where: s23 (Appendix G)*

### Q127. Are your third-party figures exact? Several were misattributed or mixed periods in earlier drafts.

Every figure is sourced in Appendix J, and the wrong ones were corrected. PagerDuty's ARR reads $501M (Q2 FY27; grew 1% in FY26); the incident.io citation drops a sample size its PDF does not state; the Relvy line separates the founders' text from the commenter's; and PagerDuty's $1.12B market cap and Datadog's $1.12B quarterly revenue are both sourced, and the match is a coincidence. Where a date is our planning case, such as Datadog adding a review state by mid-2027, the slide says so.

*Where: s26 (Appendix J), s21 (Appendix E)*

### Team and the raise

### Q128. Who am I backing, and what have you run before?

Jonathan (Johnny) Pick. From June 2022, founding platform architect at esh (eOS, esh Group), regulated banking as a service: I built the NOC from zero on Prometheus, Grafana, Datadog, OpenTelemetry, PagerDuty and CloudWatch, designed on-call, escalation and incident management across Platform, SRE and NOC with zero SEV-1 production incidents since go-live, and was primary technical owner of the SWIFT CSP audit with the Bank of Israel, BDO and EY. Before that, DevOps Architect and Team Lead at Nayax (2020 to 2022: Kubernetes adoption group-wide, about 350K IoT devices, a team of 5 to 10), and senior DevOps and full stack at PayK (2018 to 2020), where I ran NOC operations and production incident management. I built and deployed Landfall alone with coding agents: web app, API, Go CLI, macOS app and AWS production.

*Where: s14*

### Q129. Do you have an employer today, are you full-time on Landfall, and is the IP clean?

The card names me and links my LinkedIn, which still lists esh as my current full-time role, so I raise it before you do. The month I went, or go, full-time on Landfall and the written assignment of its IP to the company are facts I put in writing before the first call. Because Landfall sits in the same field as my work at esh, I also bring esh's written confirmation that it claims no rights in Landfall, or where that confirmation stands.

*Where: s14, verbal*

### Q130. Why is one person enough, who else is on the team, and has anyone on it sold to a VP Engineering?

One person is enough only until the round starts closing: a founding engineer joins then, a product engineer next, and a go-to-market hire before the seed. I have hired before: I recruited 11 to 20 engineers at esh and led 5 to 10 at Nayax. Nobody on the team has sold to a VP Engineering yet; I sell the design partners myself. The repo's 144 spec directories (141 with a spec, 133 with a plan) onboard a hire, and advisors are named once signed.

*Where: s14, s17 (Appendix A)*

### Q131. What does the gate change for the humans in the room, not only for the agents' briefs?

People still see every finding at once, but labelled: staged means not yet corroborated, and admitted means enough voices backed it, with humans carrying more weight. The postmortem headline takes admitted findings only, and the manager brief states impact and cause only from admitted findings, listing staged ones apart as not established. So a loud guess stays visible, marked staged, beside the checked finding, marked admitted, and only the checked one reaches another agent's brief.

*Where: s5, s18 (Appendix B)*

### Q132. Over the next six months, how much of your week goes to selling, and what have you stopped building?

Selling leads: the 15 interviews, three observed SEVs, the first pilot are all mine. Building narrows to step 1 and the two step-2 items that block a partner's first SEV, member join by URL and the whose-agent label; everything in step 3 waits for the founding engineer. I will give the weekly split in the meeting, with the month I went, or go, full-time on Landfall.

*Where: s24 (Appendix H), verbal*

### Q133. What is the ask: how much, on what instrument, at what cap, and in one close or in stages?

A $2M pre-seed to reach a seed round, on a post-money SAFE, lead open, with the cap set with the lead, so the deck prints none. It may close in stages so the Israel Innovation Authority's Startup Fund can match the first stage: a first $0.5M to $0.8M stays under the Authority's NIS 3M line. The $2M buys about 24 months of runway to seed-ready milestones: four design partners live, 8 to 12 paying organizations, SOC 2 and self-hosting, and 20 incidents where two harnesses shared one admitted root cause.

*Where: s15, s25 (Appendix I)*

### Q134. The only outside interest is an accelerator-style offer, and DataAgent's $10M was a pre-seed. What will the cap rest on, and what has happened since?

The cap is set with the lead, and the deck states none. It rests on what exists that day: a platform deployed on AWS production, the first real incident worked from a harness on 28 September, and the first admission on production, from an internal two-harness run on the same day. One accelerator-style offer is in discussion and nothing is signed. The Israeli rounds in this lane, Wild Moose ($7M seed), Arrakis ($8M seed, agent security) and DataAgent ($10M pre-seed, September 2026), disclosed no ARR; our seed rests on the harness metric, the report and the contract-value evidence.

*Where: s25 (Appendix I), s13*

### Q135. Is anything committed, who leads, and do you want a lead or a party round?

Nothing is committed and no lead is named: the round is lead open, and one accelerator-style offer is in discussion. It is built for one pre-seed lead, who sets the cap with us, plus operator angels, with the Israel Innovation Authority's Startup Fund matching the first stage on its MOUs. The first stage is $0.5M to $0.8M, and a first $0.6M alone funds 12 to 13 months at three people (Appendix I).

*Where: s15, s25 (Appendix I)*

### Q136. Is there a second close at a higher cap, and what unlocks the next money?

No second close and no tranches: the $2M is one pre-seed on a post-money SAFE, staged only so the Startup Fund can match its first part. The next priced round is the seed, planned for Q2 to Q4 2028, on the milestones slide 15 names: four design partners live, 8 to 12 paying organizations, SOC 2 and self-hosting, and 20 incidents where two harnesses shared one admitted root cause. A US co-investor is sought, and a first US reference is a seed milestone.

*Where: s15, s25 (Appendix I)*

### Q137. What is the burn, and how many months do the first stage and the full $2M buy?

About $45k to $50k a month at three people and $60k to $65k at four, an operator estimate. A first $0.6M alone funds 12 to 13 months at three; with a 60% Startup Fund match, about $360k, it funds about 15 to 16 months at four. The full $2M buys about 24 months: 24 months at four people is about $1.5M, and the SOC 2, self-hosting and developer-reach rows take about $0.4M.

*Where: s15, s25 (Appendix I)*

### Q138. Which milestone is the $2M sized to, and by when? Four organizations live and two paying is only about $18k to $34k of ARR.

The seed bar: 8 to 12 organizations paying for shared context, Q2 to Q4 2028, $72k to $200k ARR on year-one prices or $206k to $309k at the $25.7k midpoint, with 60% of pilot responders joining from their harness, SOC 2 and self-hosting in place, and 20 incidents where two harnesses shared one admitted root cause. Four partners live, with four signed pilots targeted by the end of Q1 2027, is the waypoint engineering buys, and each pilot that converts counts toward the 8 to 12. Each organization has its own shared context, isolated at the database.

*Where: s15, s25 (Appendix I)*

### Q139. What number are you promising, and by which date do I hold you to it?

By Q4 2027: 20 incidents where two harnesses shared one admitted root cause, and admitted findings in four customer postmortems, published as a count. Both counters start from zero: the first real incident worked from a harness ran on 28 September, and the internal two-harness run admitted its first finding the same day; neither counts toward the 20, which need two responders. Counting from a first stage closing in November 2026, Q4 2027 is month 12, well inside the round's 24 months.

*Where: s15, s13, s20 (Appendix D)*

### Q140. How is the $2M used? Seventy percent goes to engineers, and the unproven thing is demand.

Of the $2M: engineers 70%, whose builds include the Windows CLI and the Teams binding, buying four partners live; the design-partner motion 10%, buying 8 to 12 paying; the SOC 2 audit and self-hosting 10%, buying fintech pilots; and developer reach 10%, buying a public count of installs by harness. The first pilot SEV is blocked by two builds, member join by URL and the whose-agent label, which I ship myself; the founding engineer takes the rest of step 2 and step 3 while I sell.

*Where: s15, s24 (Appendix H)*

### Q141. What does the developer-reach line pay for, and which line pays the go-to-market hire before the seed?

Developer reach is the Reversim and DevOpsDays talks, content, and the tracked join links in each directory listing; the demo-room code itself is engineering. The four-person burn in Appendix I includes the go-to-market hire, and which use-of-funds row carries that salary is mine to state.

*Where: s14, s15, s25 (Appendix I)*

### Q142. What is the IIA, is its Startup Fund match inside your $2M or on top, which part of the round does it match, and does that part stay under the NIS 3M line?

The Israel Innovation Authority's Startup Fund, if approved, adds on top of the $2M: up to 60% of the matched round, capped at NIS 2M, about $533k at 3.75 shekels to the dollar (the National Law Review converts it at about $700k). It matches the round's first stage, filed on that stage's MOUs, which must cover 15% of it, with six months to close, so a first $0.6M draws about $360k. The first stage plus any prior money stays under NIS 3M counted to three months before applying, about $0.8M at 3.75, which is why the first stage is $0.5M to $0.8M. For an angel, an early commitment is part of that MOU stack.

*Where: s25 (Appendix I)*

### Q143. Which exchange rate is your runway on, and does a first $0.6M still fund 12 to 13 months at today's rate?

There is no IIA rate; we plan at 3.75 shekels to the dollar, which is deliberately conservative for the NIS 3M ceiling and for the grant. It is not conservative for a burn paid in shekels, so I bring the burn's currency and rate, and runway at today's rate beside it, to the meeting. Counsel confirms the dated rate at filing.

*Where: s25 (Appendix I)*

### Q144. Is Tnufa filed, does a devtools company get the NIS 2M ceiling, and what do the grants cost?

Tnufa is not yet filed: up to NIS 200k at 80% of budget, no investor needed, repaid through royalties on sales. The Startup Fund's DeepTech scope is confirmed in writing before we count on the NIS 2M ceiling. The costs are royalties of 3 to 5% (secondary sources) and transfer fees if IIA-funded know-how moves abroad; counsel confirms the terms.

*Where: s25 (Appendix I)*

### Q145. What am I buying? Is there a Delaware parent, where does the IP sit, does a US check count as matched private money, and what does the know-how rule cost a US buyer at exit?

The entity, where the IP sits, and whether a US check counts as the Startup Fund's matched private money come from counsel, and I bring them to the meeting. What we already print is the cost: know-how moved abroad owes transfer fees, so taking the match is a choice made with a later US parent in view.

*Where: s25 (Appendix I)*

### Q146. Does the accelerator-style offer carry anything that would dilute my SAFE, such as warrants?

Its terms are still in discussion and nothing is signed. If any of them reach the round, warrants included, I state their size as a percentage, and whether they fall away if the round fills without that investor, before a lead's term sheet.

*Where: verbal, s25 (Appendix I)*

### Q147. If I reply tomorrow, what do I get: a call, a live walkthrough, or a demo room?

A 30-minute call. The live walkthrough follows the Context-tab relabel so the room's words match the deck, with a recorded capture before it; we never demo a room whose verb contradicts the slide in front of you. In October, the demo-room code and a 60-second clip.

*Where: s15, s25 (Appendix I)*

### Q148. Is this the deck you are sending? Earlier drafts carried brackets, placeholders and HTML comments.

No bracket, placeholder or HTML comment survives in the send-ahead file; the market slide marks its estimate and its assumption in plain words, and labels such as secondary appear only in the appendix. The founder record is on slide 14 and production is on slide 13, counted on 28 September; what is still missing, such as a run with two responders, is printed as not yet run. The month I went, or go, full-time on Landfall is added to slide 14 before it goes out.

*Where: s1 to s26*

### Operator inputs: what only the founder can supply

These are why the panel's scores stayed at 5 to 6 out of 10 after the deck itself stopped changing. Each one is a fact, a decision or a thing to run, and each names the slide it goes on. The first four move the score most: the founder's full-time date and a clean IP chain, closing the two paths around the gate, the two-harness run with a fresh production count, and five of the fifteen interviews with what the two prospects said.

1. Founder commitment and IP: the month you went, or go, full-time on Landfall, with your LinkedIn brought into line; the written assignment of Landfall's IP to the company; and esh's written confirmation that it claims no rights in Landfall, or where that stands. Once the month is known, end slide 14's card with 'Built Landfall solo with coding agents; full-time since MONTH YEAR.' ('from' if the date is ahead), dropping 'across Platform, SRE and NOC' to hold its length, and put the same date in Appendix A's Solo founder row. Also confirm whether esh holds a banking license: the headline now reads 'a regulated fintech's NOC', and 'bank's' comes back only if it does.
   Slide 14 names you and links a LinkedIn that still lists esh as your current full-time role, and Landfall sits in that role's field (NOC, on-call, incident management), which in Israel can make it a service invention. A lead and the Israel Innovation Authority filing both need the date and a clean IP chain before the first call, and only you can state them.
   Goes in: s14 card and headline; s17 (Appendix A) Solo founder row; Q&A 'Do you have an employer today'; in writing before the first call

2. Close the two paths around the gate before the deck is sent. In core-api, stage Beacon's findings and hypotheses like a harness's (stamp them gated and stage them through the admission service, as edge.service.ts does, with a test), then set the Q&A answer 'Does Beacon skip the gate' back to 'staged like any agent's' with the merge date. In landfall-cli, drop 'an observation' from the note kind's description in internal/tools/tools.go, so an agent's observation enters as a finding. If the Beacon change cannot ship first, change s4 to 'Every finding a harness shares is staged', add 'Beacon: staged from step 1' under s5's source column, and list it in Appendix H step 1.
   At 7a132e9a diagnosis.service.ts appends Beacon's agent.finding and agent.hypothesis.raised with no gated marker, and the agent filter passes every row that is not a claim, so a Beacon finding reaches every joined agent's updates at once while s4, s5's diagram and Appendix B say every finding is staged. The public MIT CLI tells agents to send 'an observation' as a note, which reaches everyone unstaged; a diligence read of either repository finds both.
   Goes in: s4; s5 diagram; s18 (Appendix B); s24 (Appendix H) step 1; Q&A 'Does Beacon skip the gate'; landfall-cli

3. Run the two-responder incident: a second real person, not a second account of yours, on their own machine and harness, corroborating on the Context tab. The internal two-harness run is done (28 Sep, room 160, first admission on production).
   Every reviewer asks whether two different people trusted each other's findings; the 28 Sep run was one person with two accounts and two harnesses. Slide 6's footnote, slide 13 and Appendix I's October clip wait on it.
   Goes in: s6 footnote; s13; s17 (Appendix A); s24 (Appendix H) step 1; s25 (Appendix I); Q&A 'Has the two-harness moment ever happened', 'Running our own incidents', 'What happened on 28 September'

4. Interview and prospect evidence: five of the 15 interviews run before sending, with one countable line from them; the informal count of responders talked to or watched; what the two prospects said about their last SEV (responders with a harness open, from how many vendors, printed as 'last SEVs: N harnesses from K vendors'); whether each runs two harness vendors; and the one product decision, if any, those conversations or the field-story team changed, with its before and after.
   There is no first-party evidence in the deck, and this was a must-fix in several rounds. It is the slide-12 qualifier and the open question behind the 39% why-now card, it decides which prospect pilots first, and the prospect numbers take two phone calls.
   Goes in: s13 (in place of 'two queued'); s23 (Appendix G)

5. Before the first pilot, fix three gaps. (a) The organization-wide gate setting is read by slug outside the tenant in admission-gate.service.ts, which row-level security likely turns into 'on' with default bars on production, so Report-only mode and org-level raised bars are probably ignored: read it through resolveTenantIdBySlug and withTenant as adminAdmitEnabled does, test it as landfall_app, and verify with one Report-only share on production. (b) The telemetry proxy reads https only, so our own Prometheus, Loki and Grafana on http could not be read: allow private http sources behind an explicit per-connection setting, or put them behind https. (c) A recovered alert does not close its room (rooms 159 and 160 stayed open two days): decide whether a cleared alert closes, or proposes closing, its room, and close room 159 now.
   Appendix H's playbook reports only for two SEVs and then enforces, connects the pilot's telemetry at setup, and scopes the pager to one rotation; each gap breaks one of those in a pilot's first week. Integration tests connect as a superuser, so CI cannot see (a).
   Goes in: s24 (Appendix H); s18 (Appendix B); Q&A 'We get forty PagerDuty pages', 'Pilots start report-only', 'What does the pilot look like for my NOC lead', 'Our Prometheus, Loki and Grafana'

6. Agent votes. (a) Reachability: the CLI's default bridge mode has no vote verb and direct mode appears only when its local queue cannot open, so no agent votes on a default install; either add a direct-mode switch or a vote path in bridge mode (a landfall-cli change), or keep Appendix B's new line. (b) Voice independence: ship the owner-exclusion fix in libs/vetting/src/admission.ts (exclude an author's own agents by humanActorId and count agents per owning human in autonomous mode, with a test beside the finding-14 test), or keep Appendix B stating that a person's own agents each count.
   'Agents vote too' is slide 5's headline and the rule the code enforces, but no agent can cast a vote on a default install today, and once one can, one person plus her own agents can admit her observation. An investor in agent infrastructure asks both questions first.
   Goes in: s5; s18 (Appendix B); Q&A 'Which agents in a default install can vote today', 'my own direct-mode Claude Code corroborates it'

7. Run one ChatGPT connector read of a manager brief against production before sending; MCP_CHATGPT_COMPAT stays off until that check. If it fails or is not run, change Appendix C's 'Claude or ChatGPT on a phone' to 'Claude on a phone' and drop ChatGPT from the Q&A answers that name it.
   The docs and Appendix C promise ChatGPT, but nobody has read a brief from ChatGPT live.
   Goes in: s19 (Appendix C); Q&A 'Walk me through it', 'What ships today', 'Teams-first NOC', 'Can you sell viewer seats today'

8. Burn and runway: the currency and exchange rate behind the burn; runway at today's rate beside the 3.75 planning figure; the burn by quarter as the team grows; and confirmation that the $60k to $65k four-person burn covers the team and running costs but not the SOC 2, self-hosting and developer-reach rows, which is how Appendix I now reaches about 24 months (24 months at $60k to $65k is about $1.5M, plus about $0.4M).
   Slide 15 states about 24 months, while the printed burn alone would stretch $2M to 31 to 33 months; Appendix I now derives it, and the derivation holds only if that split is right. 3.75 is conservative for the NIS 3M line and the grant but not for a burn paid in shekels.
   Goes in: s15; s25 (Appendix I); Q&A 'What is the burn'

9. Use of funds: which row pays the go-to-market hire before the seed, and what the 10% developer-reach line pays for (talks, travel, content, listings).
   The team slide hires a seller before the seed, and the table does not show which row funds that salary; the developer-reach split is the founder's own plan.
   Goes in: s15; Q&A 'What does the developer-reach line pay for'

10. Which fund or program made the accelerator-style offer; whether your counter and its outcome-vested warrants stand, are withdrawn or wait for the lead; if they stand, the warrants' size as a percentage and whether they fall away if the round fills without that investor; and the minimum first stage you would close, with the months it funds. Verbal only: no cap, counter or post-money figure goes in any file a partner sees.
   The deck states no cap and the lead sets it; a number in writing anchors the price against you, and a lead still needs the warrants' dilution before a term sheet.
   Goes in: verbal; s25 (Appendix I); Q&A 'Does the accelerator-style offer carry anything'

11. From counsel: the legal entity, where the IP sits, whether a US check counts as the Startup Fund's matched private money, the know-how transfer terms, the Startup Fund royalty rate, written confirmation of the DeepTech scope (NIS 2M versus NIS 1.5M), and the dated exchange rate at filing. Also the Tnufa filing date.
   A US fund needs the entity and IP answers before signing, the transfer fee comes out of the exit, and the NIS 2M ceiling is unconfirmed for a devtools company. Tnufa needs no investor and is not yet filed; an earlier draft carried a filing-date placeholder.
   Goes in: s25 (Appendix I)

12. Unit economics: the October model cost per Beacon run on the production model; rooms opened per month at the P2 floor, from our own production (161 since August) or a prospect's pager history; gross margin on the $16,800 account at two SEVs a month; and break-even rooms per month. Beacon does not start on its own on production (DIAGNOSIS_AUTOSTART is off), so switch it on before October's measurement or measure per requested run, and make Appendix I's 'counted per triggered room' match.
   Revenue comes per seat but model cost comes per room, and gross margin is the first line a seed lead recomputes; the margin line has been open since round 1.
   Goes in: s25 (Appendix I); Q&A 'What does one Beacon run cost you'

13. Reliability facts: durations of the 24 Aug and 5 Sep outages (the 8 Sep crash loop ran about 30 hours), cause class and the change after each, whether any ran in a Landfall room, uptime since 8 Sep ('none since' if true), who is paged for Landfall, the on-call plan for a partner's SEV-1, the availability target a pilot contract carries, and whether the round's first stage pays for a second region or host.
   Production is one AWS region (us-east-1) on one application host. Several reviewers flag this as the first pilot risk, incident.io offers Opsgenie shops a 99.99% uptime SLA in writing, and the fact files hold the causes but not the durations, uptime, failover or an availability target.
   Goes in: s17 (Appendix A); s19 (Appendix C)

14. Pipeline depth: qualified accounts that match the slide-12 profile ('Four of N engaged'), how many of the four prospects meet all three criteria, and first meetings booked per month.
   A pipeline exactly as long as the milestone reads as if every conversation converts.
   Goes in: s13

15. At each of the two prospects in conversation: the title that signs, and who approves the MCP server and hooks and how long that review takes.
   The title narrows 'VP Engineering or Head of Platform' to one buyer, which three reviewers asked for. If security approval has to come before the install, the free CLI is a step inside the sale rather than the distribution channel slide 12 claims.
   Goes in: s12

16. Pricing decisions: the scope of the 24-month design-partner price lock (seat price only, or the whole contract); the exact platform-fee bands (the working setting is $3,000 up to 25 seats, $6,000 to 74, $12,000 above); and whether an organization's first rooms are free (a free organization tier or a trial) or every organization starts on Team. Also whether an invited viewer keeps counting as an organization member for corroboration (today it does, so a viewer could corroborate a root cause) before viewer seats are priced separately.
   The lock decides whether pilot accounts can show expansion before the seed; the bands set the $9k pilot conversion and the $16,800 account and are still marked as the operator's to set; the free-rooms decision decides whether the slide-12 test measures pull or purchases. The viewer role already exists and is written to OpenFGA as a member, which would let a $3 to $5 seat do a $20 seat's work.
   Goes in: s11; s12; s22 (Appendix F); s24 (Appendix H); Q&A 'Can you sell viewer seats today'

17. Ship the Context-tab relabel (Main context to Shared context; Relevant and Vote to Corroborate; asserted to staged) and record the merge date; then capture the slide 7 image from room 160, the real alert a harness worked on 28 September, or from the two-harness run, with names changed to roles.
   The room still says Vote, Relevant, Main context and asserted while the deck says corroborate, shared context and staged; the image on slide 7 shows the 'asserted' pill, and the live walkthrough waits on the relabel. A real room in the deck's own words is the strongest single image the deck can carry.
   Goes in: s7; s24 (Appendix H) step 1; s25 (Appendix I) next step

18. Confirm, for verbal use only, the NOC anecdote earlier drafts carried ('the loudest finding got acted on while the checked one waited'): at which company, or restate it, for example 'In the NOC, nobody could tell which finding had been checked.'
   It is your own experience, and neither slide 14 nor the Q&A carries it any more, so it is safe to say only once you confirm it.
   Goes in: verbal

19. The weekly split between selling and building for the next six months, the list of what is frozen, and how it changes once you are full-time on Landfall.
   The Israeli seed partner asked directly, and only the founder can answer.
   Goes in: verbal; s24 (Appendix H)

20. A yes or no from the field-story contacts on an anonymized reference call.
   Appendix G says 'reference call requested, not yet agreed'. The field story is the deck's only first-hand account, and partners ask to hear it directly.
   Goes in: s23 (Appendix G); s2

21. SOC 2 Type 1: the month the report is targeted, once the auditor is engaged from the round's first stage.
   Fintech pilots wait on it. An earlier draft carried the target month as a placeholder, and the deck now says only 'window Q1 2027'.
   Goes in: s19 (Appendix C)

22. Advisors: names once signed, or one dated first meeting with the StatsCraft or DevOpsDays Tel Aviv organizers.
   An earlier draft called these conversations open without a date; the deck now says advisors are named once signed, and a partner will ask who.
   Goes in: s17 (Appendix A)

### Open items: data the company does not have yet

- Harness use during live incidents, and whether an unchecked agent finding spreads between responders: no first-party data. The 15 interviews, none run yet (0-to-3 rubric; below 1.5 on private agent sessions makes channel consolidation the lead and harness joins the expansion), and three observed SEVs (pass: two of three show an agent finding nobody posted) produce it.

- The share of beachhead organizations with responders on two or more harness vendors, and organization-level harness adoption behind the 'harness-heavy half': no source measures it. The interviews and each pilot's day-90 report count it.

- The share of on-call organizations with a 24/7 NOC, and how many run two or more chat estates: unmeasured. The TAM prints the no-NOC case, and the SAM is a geography cut only.

- Model cost per Beacon run and gross margin: measured in October, and Beacon does not start on its own on production today. Until then there is no margin, payback or break-even figure.

- A two-responder record in a live room: on 28 September Claude Code and Codex worked one real alert on production and one finding was admitted, but both harnesses and both accounts were the founder's; Cursor has never joined one, and the dashboard's render inside a live MCP host (Claude, VS Code) is unverified.

- Willingness to pay: no prospect has priced the $20 seat plus platform fee, the viewer seat (first test at the first pilot's day-30 review) or SOC seats.

- Pilot outcomes: the cost-of-coordination baseline against day 90, status interrupts, findings staged then admitted, and admitted findings later contested. The 20-incident counter and the four-postmortem count start from zero.

- A reliability record: no uptime figure since 8 Sep, no availability target, one region and one application host.

- Security readiness: SOC 2 Type 1 not started (auditor from the round's first stage, window Q1 2027), SSO untested against a real enterprise identity provider, Helm self-hosting not yet run on our own account and the chart behind today's service layout, and the Linux CLI under WSL untested.

- Market inputs no vendor discloses: Datadog Incident Management attach, the incident.io, Rootly and FireHydrant customer counts behind the netting, remaining Opsgenie customers, Israeli company counts by engineering size, and the overlap among the 50,000 to 80,000 on-call organizations.

- IIA terms: the DeepTech scope for the NIS 2M ceiling, the royalty rate, foreign-check eligibility and the know-how transfer terms await counsel; Tnufa is not filed.

- Fundraising: no committed capital, no lead (the round is lead open) and no US co-investor identified.

- Moment 2 (a harness reading a service's admitted findings before a change) has no price and no build in steps 1 to 3; its first measurable is a design partner's harness reading the shared context outside an incident.

- Responders and harnesses per SEV, and whether pilots show fewer people per SEV (the risk to per-seat pricing): counted in the observed SEVs and the pilots.

- Product gaps a pilot will meet: terminal corroboration and member join by URL are step-2 builds; the platform re-check of observations has no source pointer attached; the telemetry proxy reads https only, so an organization's own Prometheus, Loki or Grafana on http cannot be read; a recovered alert does not close its room; the organization-wide Report-only setting is likely ignored on production; on a default install no agent can cast a vote; Landfall cannot merge two open rooms; and there is no Jira, JSM or ServiceNow integration.

- The field-story reference call is requested and not agreed.

- Microsoft's 'Shared Agent Context' post on partner-agent collaboration could not be read; it may describe an overlap for Azure shops.

Built 28 September 2026 from the deck review loop (four additive rounds on the original deck, a restructure to fifteen core slides, and three subtractive rounds), answered against the verified fact files of the 27 September strategy review and the code on dev. The admission rule is stated as the code enforces it: agents vote too, one voice each; humans carry more weight; a human override always wins.
