# Landfall: Short Pitch (Fusion × Base4U application)

## גרסה לטופס ההרשמה (עברית)

**מה אנחנו בונים.** Landfall ("חדר מצב"): חדר מלחמה אחד לאירוע שמתפזר היום בין Slack, Teams, Zoom, הודעות פרטיות וסוכן ה-AI שכל מגיב כבר עובד איתו. כשמשהו נשבר נפתח חדר אחד: כל מגיב מביא לתוכו את הסוכן שלו, וכל ממצא או השערה מאושרים לפני שהם נכנסים להקשר של כל השאר. מה שהחדר אישר בפועל הוא מה שנשמר בזיכרון הארגוני.

**הבעיה.** התקשורת מפוזרת בין Slack, Teams ו-Zoom בו-זמנית, וכל מגיב חוקר בסשן AI פרטי שאף אחד אחר לא רואה. ממצאים עוברים בהעתק-הדבק, בצילומי מסך ובהודעות פרטיות. שני אנשים רודפים אחרי אותה השערה בלי לדעת; תשובה בטוחה ושגויה של סוכן אחד מתפשטת בחדר כי שום דבר לא מפריד בין טענה לעובדה מאושרת; וכל מנהל שרוצה סטטוס שובר את הריכוז של מי שחוקר. אחר כך ה-postmortem הוא ארכיאולוגיה, ושום דבר מזה לא מגיע לאירוע הבא.

**למי.** צוותי on-call, NOC ו-SOC: המגיבים עצמם, וגם בעלי שירות, מנהלים ובעלי עניין שנשאבים לאירוע. תקלה או אירוע אבטחה, החדר הוא אותו חדר.

**למה דווקא עכשיו.** בעיית התיאום זזה ממקומה. השימוש היומי בסוכני AI בקרב מהנדסים עלה מ-47.3% ל-80.8% בתוך שנה, בחציון של חמישה סוכנים לכל מהנדס, כך שגשר של שישה אנשים יכול להחזיק 30 עד 60 סשנים פרטיים. סוכני ה-AI SRE כבר ממומנים ועובדים, והם מוסרים למגיבים את הכיוון הראשון; שלב הפתרון האנושי שמגיע אחריו, בכל ערוץ ובכל harness, הוא החלק ששום דבר לא נבנה בשבילו. Landfall נבנה בדיוק לשלב הזה: סוכן AI בתוך החדר, ה-harness של כל מגיב שמצטרף דרך MCP, ושער אישור שקובע מה נכנס להקשר שלהם. זה סוג המוצר שהתוכנית מחפשת.

---

## English version

**What we're building.** Landfall ("situation room"): one live war room for an incident that today scatters across Slack, Teams, Zoom, DMs and every responder's favorite harness, the coding agent they already use. When something breaks, a single room opens: each responder brings the harness they already work in, every finding or hypothesis is admitted before it enters anyone else's context, and only what the room actually admitted is kept as organizational memory.

**The problem.** Comms split across Slack, Teams and Zoom at once, and each responder investigates in a private AI session nobody else can see. Findings travel by paste, screenshot and DM. Two people chase the same hypothesis without knowing it; one agent's confident wrong answer spreads because nothing separates a claim from an accepted fact; and every manager who wants status breaks an investigator's focus. Afterward the postmortem is archaeology, and none of it reaches the next incident.

**For:** on-call engineering, NOC and SOC teams, plus the service owners, managers and stakeholders pulled in. An outage or a breach, the room is the same.

**Why now:** the coordination problem moved. Daily AI-agent use among engineers went from 47.3% to 80.8% in a year, at a median of five agents each, so a six-person bridge can carry thirty to sixty private agent sessions. The AI SREs are funded and working, and they hand over the first direction; the human resolution phase that follows, across every channel and every harness, is the part nothing was built for. Landfall is built for exactly that phase: an AI agent in the room, every responder's harness joining over MCP, and an admission gate deciding what reaches their context.
