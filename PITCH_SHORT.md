# Landfall — Short Pitch (Fusion × Base4U application)

## גרסה לטופס ההרשמה (עברית)

**מה אנחנו בונים.** Landfall ("חדר מצב") — פלטפורמת תגובה לאירועי תקלה (Incident Response) שבנויה סביב שיחה. כשמשהו נשבר, נפתח "חדר מלחמה" אחד משותף: אנשי הצוות וסוכני AI חוקרים יחד באותו thread, ובמקום דשבורד קבוע — נבנה דשבורד שמותאם ספציפית לאירוע מתוך הנתונים שנמצאים תוך כדי החקירה.

**הבעיה.** היום, כשמשהו נשבר, זה בלגן. התקשורת מפוזרת בין Slack, Teams ו-Zoom בו-זמנית — עומס קוגניטיבי והחלפת הקשר מתמדת. כמה אנשים חוקרים במקביל בלי שום נראות אחד לשני, כל אחד בטרמינל ובשיתוף מסך משלו, ומכפילים עבודה. הדשבורדים סטטיים וגנריים, לא מותאמים לאירוע. והתהליך איטי ומלא פגישות — שיחות ארוכות, חקירה ידנית, ודפי סטטוס ו-postmortem שנכתבים בדיעבד. ה-MTTR נפגע והידע מתאדה כשהשיחה נגמרת.

**למי.** SREs, מהנדסי on-call וצוותי תגובה לאירועים — וגם בעלי שירות, בעלי עניין וצוותי אבטחה שנשאבים לתקלה.

**למה דווקא עכשיו.** רק עכשיו סוכני AI מספיק טובים כדי לחקור *בתוך השיחה עצמה* — לשלוף מטריקות ולוגים, לתאם שינויים אחרונים, ולהציע תיקונים — וכדי לייצר דשבורד ייעודי לאירוע on-the-fly במקום מסך קבוע. עם תוספים (Claude Code, Codex וכו') כל חבר צוות עובד בכלי האהוב עליו, בזמן שהחקירה והדשבורדים שלו זורמים בחזרה לחדר המשותף וגלויים לכולם. Landfall עצמו נבנה בגישה agentic ו-AI-native — בדיוק הדור שהתוכנית מחפשת.

---

## English version

**What we're building.** Landfall ("situation room") — a conversation-first incident-response platform. When something breaks, one shared war room spins up: responders and AI agents investigate together in a single thread, and instead of a static dashboard, a canvas tailored to that specific incident materializes from the data found along the way.

**The problem.** Today incident response is a scramble: comms split across Slack, Teams, and Zoom at once (context-switching, cognitive load); responders investigate in parallel with no visibility into each other; dashboards are static and generic; and the process is slow and meeting-heavy, with status pages and postmortems written after the fact. MTTR suffers; knowledge evaporates when the call ends.

**For:** SREs, on-call engineers, and incident responders — plus service owners, stakeholders, and security teams.

**Why now:** AI agents can finally investigate inside the conversation and generate incident-specific dashboards on the fly. With plugins (Claude Code, Codex, etc.), everyone works in their favorite tool while their findings flow back into one shared, visible war room. And Landfall itself is built the AI-native, agentic way this program is looking for.
