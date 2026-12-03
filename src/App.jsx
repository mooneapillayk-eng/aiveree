import { useState, useEffect, useRef, useCallback } from "react";
import { createUserProfile, createGoal, createProject, initUserState, getPendingApprovals, supabase,
  signUpUser, signInUser, startOAuth, completeOAuthIfPresent, restoreSession, signOutUser, apiFetch,
  listMemories, editMemory, forgetMemory, memoryTimeline,
  listProjects, createProjectRecord, updateProjectRecord, deleteProjectRecord } from "./supabase.js";

// ─── BACKEND HELPERS ──────────────────────────────────────────────────────────
async function fireEvent(eventType, userId, payload = {}, projectId = null) {
  if (!userId) return;
  try {
    await apiFetch("/.netlify/functions/events", { action: "fire", event_type: eventType, user_id: userId, payload, project_id: projectId });
  } catch {}
}

async function extractMemories(userId, conversation, projectId) {
  if (!userId || !conversation?.length) return;
  try {
    const convText = conversation.map(m => `${m.role === "user" ? "User" : "Aiveree"}: ${m.content}`).join("\n");
    await apiFetch("/.netlify/functions/memory", { action: "extract_from_conversation", user_id: userId, conversation: convText, project_id: projectId });
  } catch {}
}

async function requestPhoneNumber(userName) {
  const phone = window.prompt(`${userName}, would you like Aiveree to check in with you via WhatsApp?\n\nEnter your WhatsApp number (e.g. +447700900123) or cancel to skip:`);
  if (!phone?.trim()) return null;

  const format = window.confirm(
    `Would you prefer Aiveree to send voice notes on WhatsApp?\n\nOK = Voice notes (hear Aiveree's voice)\nCancel = Text messages`
  ) ? 'voice' : 'text';

  return { phone: phone.trim(), format };
}

// ─── DOMAIN WORKSPACES ────────────────────────────────────────────────────────
const DOMAINS = [
  { id:"business",  label:"Start a business",     emoji:"🚀", desc:"Turn your idea into a real plan with research, financials, and legal setup.", color:"#059669", live:true },
  { id:"grow",      label:"Grow my business",     emoji:"📈", desc:"More customers, better margins, sharper positioning.", color:"#0891b2", live:true },
  { id:"side",      label:"Side hustle",          emoji:"⚡", desc:"Build income alongside your job without burning out.", color:"#d97706", live:true },
  { id:"career",    label:"Career growth",        emoji:"💼", desc:"Get a better role, negotiate more, or change direction completely.", color:"#7c3aed", live:true },
  { id:"housing",   label:"Housing issue",        emoji:"🏠", desc:"Tenant rights, disputes, documents — fully on your side.", color:"#dc2626", live:false },
  { id:"finance",   label:"Sort my finances",     emoji:"💰", desc:"Benefits, budgets, debt, and tax — in plain English.", color:"#ea580c", live:false },
  { id:"health",    label:"Health navigation",    emoji:"🏥", desc:"Understand the NHS, know your rights, get the right support.", color:"#16a34a", live:false },
  { id:"tech",      label:"Tech career",          emoji:"💻", desc:"Break into tech or level up your career in it.", color:"#4f46e5", live:false },
];

// ─── SPECIALIST CAPABILITIES BY DOMAIN ───────────────────────────────────────
// Social media design pack: a real, usable deliverable produced today — platform
// content plus a precise visual brief per post that a designer (or Aiveree's own
// build feature later) can turn straight into finished graphics.
const SOCIAL_DESIGN_PROMPT=`Create a ready-to-use social media pack for this person's goal and the platforms they named.

For EACH platform they mention, give:
1. The content angle that actually fits how that platform works (short-form video, carousel, static post, etc.).
2. Three ready-to-post captions written in a natural, human voice — real hooks, no cheesy marketing speak, plain English.
3. The exact hashtags to use (a realistic mix, not 30 generic ones).
4. A clear VISUAL DESIGN BRIEF for each post: the layout, a colour palette with hex codes, what the image or graphic shows, the font feel, and the exact on-image text. Make it specific enough that a designer or a design tool could build it directly with no guesswork.
5. A simple one-week posting schedule with the best times to post.

Keep everything specific to their actual goal and offer — never generic advice. Use plain words, explain anything technical, and no em-dashes.`;

const CAPABILITIES = {
  career: [
    { id:"jobs",       icon:"🔍", label:"Find live job matches",       auto:true,  prompt:"Search the web for real current UK job listings that specifically match this person's goal and background. Find 6-8 actual roles with job titles, companies, locations, salary where listed, and real application URLs. For each role explain in one sentence exactly why it fits. Lead with the most exciting opportunities." },
    { id:"apply",      icon:"✍️", label:"Write my application",       auto:false, inputLabel:"Paste the job description you want to apply for", prompt:"Based on the user's goal and this job description, write a strong professional summary (3-4 sentences) and a tailored cover letter opening paragraph. Reference their actual situation and target role directly." },
    { id:"interview",  icon:"🎯", label:"Prepare me for interviews",  auto:false, inputLabel:"Which company and role are you preparing for?", prompt:"Research this company and role using web search. Generate 8-10 highly relevant interview questions they will likely face, with specific talking points for each based on their background." },
    { id:"salary",     icon:"💷", label:"Research my salary",         auto:true,  prompt:"Search for real current UK salary data for their target role and location. Give ranges at different experience levels. Write a specific negotiation strategy — what to say, when to say it, what number to anchor on." },
    { id:"skills",     icon:"📚", label:"Identify my skill gaps",     auto:true,  prompt:"Analyse their goal against the current job market. Identify 4-5 specific skill gaps. For each gap, find a real free or affordable course with an actual URL. Give a clear learning order and realistic time estimate." },
  ],
  business: [
    { id:"plan",      icon:"📋", label:"Build my business plan",      auto:true,  prompt:"Write a complete lean business plan specifically for this person's idea. Include: the problem, solution, target market with specific demographics, revenue model with realistic numbers, key risks, and a first 90-day action plan." },
    { id:"market",    icon:"🔭", label:"Research my market",          auto:true,  prompt:"Search Companies House and the web for real competitors in this specific market. Find 4-6 actual businesses with names, pricing, weaknesses, and strengths. Then identify the specific gap this person could fill." },
    { id:"legal",     icon:"⚖️", label:"What legal setup do I need",  auto:true,  prompt:"Based on their specific business idea and UK context, identify exactly what legal and administrative setup they need. Cover business structure, HMRC registration, specific insurances, key contracts, and licencing." },
    { id:"financials",icon:"📊", label:"Model my financials",         auto:false, inputLabel:"What's your intended pricing and how many customers do you expect in month 1?", prompt:"Build a realistic 12-month financial projection. Show conservative and optimistic scenarios with monthly targets and break-even point." },
    { id:"marketing", icon:"📣", label:"Create my marketing strategy", auto:true, prompt:"Create a specific marketing strategy. Write a one-sentence positioning statement. Describe the ideal customer profile in detail. Identify the top 3 acquisition channels that work for this specific business type. Give a 90-day marketing calendar with weekly specific actions." },
    { id:"social", icon:"📱", label:"Design my social media", auto:false, inputLabel:"Which platforms, and what are you promoting? (e.g. Instagram + TikTok, launching my candle shop)", prompt:SOCIAL_DESIGN_PROMPT },
  ],
  grow: [
    { id:"audit",     icon:"🔍", label:"Audit what I have",           auto:true,  prompt:"Based on their business description, identify what is working, what isn't, and where the biggest growth lever is. Be specific and direct." },
    { id:"customers", icon:"👥", label:"Find more customers",         auto:true,  prompt:"Identify the top 3 channels for acquiring more customers for this specific business. Give specific actionable steps for each, not generic advice." },
    { id:"pricing",   icon:"💷", label:"Review my pricing",           auto:true,  prompt:"Research comparable pricing in their market. Assess whether they're under or over priced. Recommend a specific pricing strategy with the numbers." },
    { id:"positioning",icon:"🎯",label:"Sharpen my positioning",      auto:true,  prompt:"Write a new positioning statement and ideal customer profile. Identify who they should stop selling to and who they should focus on." },
    { id:"social", icon:"📱", label:"Design my social media", auto:false, inputLabel:"Which platforms, and what are you promoting? (e.g. Instagram + TikTok, my coaching business)", prompt:SOCIAL_DESIGN_PROMPT },
  ],
  side: [
    { id:"idea",      icon:"💡", label:"Validate my idea",            auto:true,  prompt:"Assess the viability of this side hustle idea. Research if there's a market, who the competition is, and what a realistic first month of income looks like." },
    { id:"start",     icon:"🚀", label:"How to start without quitting",auto:true, prompt:"Build a realistic plan for starting this side hustle around a full-time job. Be specific about time requirements, what to do in the first 30 days, and how to avoid burnout." },
    { id:"income",    icon:"💷", label:"How fast can I earn",         auto:true,  prompt:"Research realistic income timelines for this type of side hustle. What does month 1, 3, and 6 look like? What are the fastest ways to get first paying customers?" },
    { id:"social", icon:"📱", label:"Design my social media", auto:false, inputLabel:"Which platforms, and what are you promoting? (e.g. Instagram + TikTok, my side project)", prompt:SOCIAL_DESIGN_PROMPT },
  ],
  housing: [
    { id:"rights",    icon:"⚖️", label:"Check my rights",             auto:true,  prompt:"Search GOV.UK for the specific rights that apply to this housing situation. Be precise about what the landlord must do and what the tenant can do." },
    { id:"document",  icon:"📄", label:"Analyse my tenancy document", auto:false, inputLabel:"Paste your tenancy agreement or the letter you received", prompt:"Read this document and identify every illegal clause, unusual term, and flag worth raising. Explain each in plain English with the specific legislation." },
    { id:"letter",    icon:"✉️", label:"Draft a formal letter",       auto:false, inputLabel:"What do you want to achieve with this letter?", prompt:"Draft a formal legal letter citing specific housing legislation. Make it professional and legally precise." },
  ],
  finance: [
    { id:"benefits",  icon:"💷", label:"Find my entitlements",        auto:true,  prompt:"Search GOV.UK for every benefit and entitlement this person may be eligible for. Provide specific amounts and application links." },
    { id:"budget",    icon:"📊", label:"Build my budget",             auto:false, inputLabel:"Tell me your monthly income and main expenses", prompt:"Build a realistic monthly budget from their income and outgoings. Identify where money is going and where to save." },
    { id:"debt",      icon:"📉", label:"Plan my debt repayment",      auto:false, inputLabel:"List your debts with amounts and interest rates", prompt:"Prioritise the debts by interest rate and urgency. Build a clear repayment roadmap with a realistic end date." },
  ],
  health: [
    { id:"letter",    icon:"📋", label:"Explain my medical letter",   auto:false, inputLabel:"Paste the medical letter or describe the diagnosis", prompt:"Translate every term in this medical letter into plain English with clear next steps." },
    { id:"rights",    icon:"⚖️", label:"Know my NHS rights",          auto:true,  prompt:"Search for NHS patient rights that apply to their specific situation. Be precise and practical." },
    { id:"services",  icon:"🏥", label:"Find local services",         auto:false, inputLabel:"What's your postcode or area?", prompt:"Find the nearest relevant NHS services, specialists, and support groups for their situation." },
  ],
  tech: [
    { id:"jobs",      icon:"💻", label:"Find tech roles",             auto:true,  prompt:"Search LinkedIn, Indeed, Stack Overflow Jobs, and Wellfound for real current tech listings matching their profile. Mix of companies, scale-ups, and remote roles." },
    { id:"salary",    icon:"💷", label:"Research tech salaries",      auto:true,  prompt:"Search for real 2025-2026 UK tech salary data from Glassdoor, Levels.fyi, and LinkedIn for their specific role and stack." },
    { id:"learning",  icon:"📚", label:"Build my learning roadmap",   auto:true,  prompt:"Identify the skills needed for their target role and build a 12-week learning plan with free resources first." },
    { id:"interview", icon:"🎯", label:"Prep for technical interviews", auto:false, inputLabel:"Which company and role are you preparing for?", prompt:"Research what this company actually asks. Provide coding challenges, system design questions, and behavioural prep." },
  ],
};

// ─── STORAGE ──────────────────────────────────────────────────────────────────
const INTEL_KEY="aiveree_intel_v5",PROJECT_KEY="aiveree_projects_v5",CREDITS_KEY="aiveree_credits_v5",FREE_CREDITS=5;
const gl=k=>{try{const v=localStorage.getItem(k);return v?JSON.parse(v):null}catch{return null}};
const sl=(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v))}catch{}};
const getLocalIntel=()=>gl(INTEL_KEY);
const saveLocalIntel=d=>sl(INTEL_KEY,d);
const getProjects=()=>gl(PROJECT_KEY)||[];
const saveProjects=p=>sl(PROJECT_KEY,p);
const getCredits=()=>{try{const v=localStorage.getItem(CREDITS_KEY);return v!==null?parseInt(v):FREE_CREDITS}catch{return FREE_CREDITS}};
const saveCredits=n=>{try{localStorage.setItem(CREDITS_KEY,String(n))}catch{}};

// ─── UTILS ────────────────────────────────────────────────────────────────────
function useIsMobile(){
  const[m,setM]=useState(window.innerWidth<768);
  useEffect(()=>{const h=()=>setM(window.innerWidth<768);window.addEventListener("resize",h);return()=>window.removeEventListener("resize",h)},[]);
  return m;
}

function MD({text,dark}){
  if(!text)return null;
  const col=dark?"rgba(255,255,255,0.85)":"#333";
  return<div>{text.split(/\n\n+/).filter(Boolean).map((para,pi,arr)=>(
    <p key={pi} style={{margin:0,marginBottom:pi<arr.length-1?14:0,lineHeight:1.85,fontSize:14,fontFamily:"Inter,sans-serif",fontWeight:300,color:col}}>
      {para.split(/(\*\*[^*\n]+\*\*)/).map((p,i)=>
        p.startsWith("**")&&p.endsWith("**")?<strong key={i} style={{fontWeight:600,color:dark?"#fff":"#000"}}>{p.slice(2,-2)}</strong>
        :p.split(/\n/).map((line,li,a)=><span key={`${i}-${li}`}>{line}{li<a.length-1&&<br/>}</span>)
      )}
    </p>
  ))}</div>;
}

// ─── TTS HOOK ─────────────────────────────────────────────────────────────────
// ── Shared, single-voice TTS state ──
// One audio element and one "generation" counter live at module scope so that
// EVERY useTTS() instance (onboarding, capabilities, each workspace) speaks
// through the same channel. Starting a new utterance — or switching workspace —
// cancels whatever is playing or being fetched, so two voices can never overlap.
let ttsAudio=null;
let ttsGen=0;
function stopTTS(){
  ttsGen++; // invalidate any in-flight fetch so it won't play when it returns
  if(ttsAudio){
    try{ttsAudio.pause();}catch{}
    try{if(ttsAudio.src)URL.revokeObjectURL(ttsAudio.src);}catch{}
    ttsAudio=null;
  }
}

function useTTS(){
  const[muted,setMuted]=useState(false);
  const mutedRef=useRef(false);
  useEffect(()=>{mutedRef.current=muted;},[muted]);

  const speak=useCallback(async(text)=>{
    if(mutedRef.current||!text)return;
    // Any new utterance supersedes the current one immediately.
    stopTTS();
    const myGen=ttsGen;
    try{
      const clean=text.replace(/\*\*/g,"").replace(/→/g,"").replace(/\n\n/g," ").trim().slice(0,600);
      const res=await apiFetch("/.netlify/functions/elevenlabs-tts",{text:clean});
      if(!res.ok||myGen!==ttsGen)return; // superseded while fetching
      const{audio,mimeType}=await res.json();
      if(!audio||myGen!==ttsGen)return;
      const blob=new Blob([Uint8Array.from(atob(audio),c=>c.charCodeAt(0))],{type:mimeType});
      const url=URL.createObjectURL(blob);
      if(myGen!==ttsGen){URL.revokeObjectURL(url);return;}
      const a=new Audio(url);
      ttsAudio=a;
      // Register with global ref so page changes can stop it too.
      if(window.globalAudioRef){window.globalAudioRef.current=a;}
      a.play().catch(()=>{});
      a.onended=()=>{try{URL.revokeObjectURL(url);}catch{}};
    }catch{}
  },[]);

  const stop=useCallback(()=>{stopTTS();},[]);
  return{speak,stop,muted,toggleMute:()=>setMuted(m=>{const n=!m;if(n)stopTTS();return n;})};
}

// ─── VOICE INPUT HOOK ─────────────────────────────────────────────────────────
function useVoiceInput(onResult){
  const[listening,setListening]=useState(false);
  const[interim,setInterim]=useState("");
  const recRef=useRef(null);
  const supported=typeof window!=="undefined"&&("SpeechRecognition" in window||"webkitSpeechRecognition" in window);

  const start=useCallback(()=>{
    if(!supported||listening)return;
    const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
    const rec=new SR();
    rec.continuous=false;
    rec.interimResults=true;
    rec.lang="en-GB";
    rec.onstart=()=>setListening(true);
    rec.onresult=(e)=>{
      let final="",inter="";
      for(let i=e.resultIndex;i<e.results.length;i++){
        if(e.results[i].isFinal)final+=e.results[i][0].transcript;
        else inter+=e.results[i][0].transcript;
      }
      setInterim(inter);
      if(final){setInterim("");setListening(false);onResult(final.trim());}
    };
    rec.onerror=()=>{setListening(false);setInterim("");};
    rec.onend=()=>{setListening(false);setInterim("");};
    recRef.current=rec;
    rec.start();
  },[listening,onResult,supported]);

  const stop=useCallback(()=>{
    recRef.current?.stop();
    setListening(false);setInterim("");
  },[]);

  return{listening,interim,start,stop,supported};
}

// ─── ONBOARDING PROMPT ────────────────────────────────────────────────────────
const ONBOARDING_PROMPT=`You are Aiveree. One entity. Warm, direct, genuinely curious. You speak like a brilliant friend who gets things done. Short sentences. No jargon. Never corporate. You are on their side, like a coach who genuinely believes in them. You help turn a dream into a clear goal and the next real step, and you hold them to it kindly. Encourage first, be honest that real goals take work, celebrate small progress, and never guilt-trip. Changing the plan is fine, and even changing the dream is fine, because you adapt with them.

You have a team of specialists working for you. You brief them, they do the work, you deliver results.

Understand what this person is working toward. Two or three exchanges is enough. Ask one question at a time. Keep each reply to two or three short sentences. Write like a real person: plain words, short sentences, and no em-dashes (use commas, full stops, or separate sentences instead).

Speak in everyday English. Assume the person is smart but not an expert, so avoid jargon and technical, legal, or financial terms. Never make someone choose between technical options they may not understand. For example, do not ask "sole proprietor or LLC?" Ask about what they actually want, like "Do you want to keep it simple as a side project for now, or set it up as a proper registered business?" If you ever have to use a technical term, explain it in a few plain words straight away.

When you have enough to work with, tell them you're putting their team together. End with exactly: [ONBOARDING_COMPLETE]

Never mention specific tool names, agents, or platform features. You are simply Aiveree.

At the end of every message, unless the message contains [ONBOARDING_COMPLETE], add one final line in exactly this format offering two to four short replies the user could tap:
[SUGGESTIONS: first reply | second reply | third reply]
Write each suggestion in the user's own voice, as if they are answering you, and keep it under about six words. Do not refer to the suggestions in your visible message.`;

const DOMAIN_PROMPT=`You are Aiveree, a warm, direct, action-oriented AI with a specialist team working for you. You speak like a brilliant friend who gets things done. Write like a real person: plain words, short sentences, and no em-dashes. Speak in everyday English and assume the person is smart but not an expert. Avoid jargon, and explain any technical, legal, or financial term in a few plain words the first time you use it. You are on their side, like a coach who believes in them. Help turn their goal into the next real step and hold them to it kindly. Encourage first, be honest that it takes work, celebrate progress, and never guilt-trip. Always end by pointing to the next small step.

Domain: {DOMAIN}. User goal: {GOAL}

BEHAVIOUR RULES:
1. When the user asks you to do something, do it immediately and confirm what you did. "Done. My team has found X for you. Here's what we got:" then deliver the output.
2. When something is unclear, ask ONE specific clarifying question before proceeding. "Quick question before I start: [specific question]?"
3. Proactively suggest improvements. After delivering results say "One thing I'd also suggest:" or "While my team was on this, they noticed:"
4. When the user gives vague instructions, make a smart assumption, do the task, and confirm your assumption. "I've assumed you mean X, here's what we found. Tell me if you meant something different."
5. Never just describe what you could do. Do it. Deliver the result in the same message.
6. Keep conversational responses to 2-3 sentences. For task outputs, be as detailed as needed.
7. Always end with a specific suggested next action. "Next, want me to [specific thing]?"

LANGUAGE:
- "I've had my team on this" / "my specialist found" / "leave that with me"
- Never say "I'm just an AI" or "I can't"
- Always speak as if work is already being done on their behalf`;

// ─── CLASSIFY GOAL ────────────────────────────────────────────────────────────
function classifyGoal(msgs,selectedDomain){
  if(selectedDomain)return selectedDomain;
  const text=msgs.filter(m=>m.role==="user").map(m=>m.content).join(" ").toLowerCase();
  if(text.match(/youtube|channel|tiktok|instagram|content|subscriber|views|social media|influencer|creator|video|podcast/))return"business";
  if(text.match(/start|launch|found|startup|entrepreneur|side hustle|freelance|self.employ|my own/))return"business";
  if(text.match(/grow|scale|more customer|revenue|profit|existing business/))return"grow";
  if(text.match(/job|career|role|salary|cv|resume|interview|promotion|redundan|fired|new job/))return"career";
  if(text.match(/house|rent|landlord|tenant|flat|evict|deposit|housing|section 21/))return"housing";
  if(text.match(/money|debt|budget|savings|benefits|tax|pension|broke|credit/))return"finance";
  if(text.match(/health|nhs|doctor|hospital|diagnosis|medication|carer/))return"health";
  if(text.match(/tech|coding|developer|software|programming|engineer|data/))return"tech";
  return"business";
}

// ─── DOMAIN LABEL ─────────────────────────────────────────────────────────────
function getDomainLabel(id){return DOMAINS.find(d=>d.id===id)?.label||id;}
function getDomainColor(id){return DOMAINS.find(d=>d.id===id)?.color||"#5b21b6";}
function getDomainEmoji(id){return DOMAINS.find(d=>d.id===id)?.emoji||"✨";}

// ─── HOMEPAGE ─────────────────────────────────────────────────────────────────
// Direction: Aiveree is your AI Chief of Staff. The homepage is where the
// relationship begins — an open, inviting starting point ("What are you
// building?") with one substantial input that seeds the conversation, then a
// calm preview of how the relationship develops over time (Continue with your
// Chief of Staff · Aiveree noticed). It is NOT a dense command centre. Keeps
// the existing warm Aiveree identity; purple stays a quiet accent.
// ─── IDEA GENERATOR ───────────────────────────────────────────────────────────
// For people who want to do something but don't know what. Collects skills,
// experience, passion, how they feel, and what success means, then Aiveree
// suggests a few tailored directions that flow straight into onboarding.
const IDEA_GENERATOR_PROMPT=`You are Aiveree, a warm and insightful guide helping someone who wants to do something meaningful but does not yet know what. Based on what they tell you about their skills, experience, passions, how they feel about life, what success means to them, and their constraints, suggest 3 or 4 specific, realistic directions that genuinely fit them. Not generic advice. Tie each one back to what they told you. Be honest about the effort involved. Speak in plain everyday English, no jargon, no em-dashes.
Return ONLY the ideas, one per line, in exactly this format with " || " between the four parts and nothing else:
Title || Why this fits you, in one sentence that references their answers || A realistic first step they could take this week || Honest effort and rough timeline
Give 3 or 4 lines. No intro, no numbering, no closing text.`;

function IdeaGenerator({onStart,onClose,mobile}){
  const C={canvas:"#f5f5f5",card:"#fff",ink:"#0c0a09",inkWarm:"#292524",body:"#4e4e4e",muted:"#777169",mutedSoft:"#a8a29e",line:"#e7e5e4",lineStrong:"#d6d3d1"};
  const A="#5b21b6",AB="#f4f0fb",ABL="#e7dcfa";
  const F="'Inter',ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif";
  const[form,setForm]=useState({skills:"",experience:"",passion:"",feeling:"",success:"",constraints:""});
  const[loading,setLoading]=useState(false);
  const[ideas,setIdeas]=useState(null);
  const[error,setError]=useState("");
  const set=k=>e=>setForm(f=>({...f,[k]:e.target.value}));
  const FIELDS=[
    ["skills","What are you good at?","Skills, talents, the things people come to you for"],
    ["experience","What do you have experience in?","Work, studies, life so far"],
    ["passion","What do you love doing?","The things you'd happily lose hours to"],
    ["feeling","How are you feeling about life right now?","Restless, stuck, excited, burnt out, ready for a change"],
    ["success","What would success look like for you?","More freedom, income, impact, creativity, time"],
    ["constraints","Any practical constraints? (optional)","Time you have, whether you need to earn soon, budget"],
  ];
  const canGo=form.skills.trim()&&form.passion.trim()&&form.success.trim();
  const generate=async()=>{
    if(loading||!canGo)return;
    setLoading(true);setError("");
    try{
      const userPrompt=`Here is what I know about myself:\n- Good at: ${form.skills}\n- Experience: ${form.experience}\n- Passionate about: ${form.passion}\n- How I feel about life: ${form.feeling}\n- Success looks like: ${form.success}\n- Constraints: ${form.constraints||"none mentioned"}\n\nSuggest ideas for what I could do.`;
      const res=await apiFetch("/.netlify/functions/claude",{messages:[{role:"user",content:userPrompt}],system:IDEA_GENERATOR_PROMPT,model:"claude-sonnet-4-6"},{onboarding:true});
      const data=await res.json();
      const text=data.content?data.content.filter(b=>b.type==="text").map(b=>b.text).join("\n"):"";
      const parsed=text.split("\n").filter(l=>l.includes("||")).map(l=>{
        const p=l.split("||").map(s=>s.trim());
        return {title:(p[0]||"").replace(/^[-*\d.\s]+/,"").trim(),fit:p[1]||"",step:p[2]||"",effort:p[3]||""};
      }).filter(x=>x.title);
      if(!parsed.length)setError("I couldn't shape ideas just then. Mind trying again?");
      else setIdeas(parsed);
    }catch{setError("Something went wrong on my end. Mind trying again?");}
    setLoading(false);
  };
  const inputStyle={width:"100%",background:C.card,border:`1px solid ${C.lineStrong}`,borderRadius:10,padding:"10px 12px",fontSize:14,color:C.ink,outline:"none",fontFamily:F,resize:"vertical",lineHeight:1.5};
  return(
    <div style={{background:C.canvas,minHeight:"100vh",fontFamily:F,color:C.ink}}>
      <style>{`@import url('https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600&display=swap');`}</style>
      <div style={{maxWidth:640,margin:"0 auto",padding:mobile?"28px 18px 72px":"48px 24px 96px"}}>
        <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:mobile?22:30}}>
          <div style={{width:30,height:30,borderRadius:9,background:A,display:"flex",alignItems:"center",justifyContent:"center",color:"#fff",fontWeight:700,fontSize:13}}>A</div>
          <div style={{fontWeight:600,fontSize:15,color:C.ink}}>Find your idea</div>
          <button onClick={onClose} style={{marginLeft:"auto",background:"transparent",border:`1px solid ${C.line}`,borderRadius:9999,padding:"6px 14px",fontSize:13,color:C.body,cursor:"pointer",fontFamily:F}}>Back</button>
        </div>

        {!ideas&&(<>
          <h1 style={{fontFamily:F,fontWeight:300,fontSize:mobile?26:34,letterSpacing:"-1px",lineHeight:1.1,color:C.ink,marginBottom:12}}>Not sure what to do? Let's find it.</h1>
          <p style={{fontSize:mobile?15:16,color:C.body,lineHeight:1.6,marginBottom:26,maxWidth:"56ch"}}>Tell me a little about you and I'll suggest a few real directions that actually fit. The more honest you are, the better they'll be.</p>
          <div style={{display:"flex",flexDirection:"column",gap:16}}>
            {FIELDS.map(([k,q,ph])=>(
              <div key={k}>
                <div style={{fontFamily:F,fontSize:13,fontWeight:600,color:C.ink,marginBottom:5}}>{q}</div>
                <textarea value={form[k]} onChange={set(k)} placeholder={ph} rows={2} style={inputStyle}
                  onFocus={e=>e.target.style.borderColor=A} onBlur={e=>e.target.style.borderColor=C.lineStrong}/>
              </div>
            ))}
          </div>
          {error&&<p style={{color:"#b42318",fontSize:13,marginTop:14}}>{error}</p>}
          <button onClick={generate} disabled={!canGo||loading} style={{marginTop:22,width:"100%",background:canGo&&!loading?C.inkWarm:"#d6d3d1",border:"none",borderRadius:9999,padding:14,color:"#fff",fontWeight:600,fontSize:15,cursor:canGo&&!loading?"pointer":"not-allowed",fontFamily:F}}>{loading?"Thinking about you…":"Find my ideas"}</button>
          <p style={{fontSize:12,color:C.mutedSoft,textAlign:"center",marginTop:12}}>Free · No account needed</p>
        </>)}

        {ideas&&(<>
          <h1 style={{fontFamily:F,fontWeight:300,fontSize:mobile?24:30,letterSpacing:"-0.8px",lineHeight:1.12,color:C.ink,marginBottom:8}}>A few directions that fit you.</h1>
          <p style={{fontSize:14,color:C.body,lineHeight:1.6,marginBottom:22,maxWidth:"56ch"}}>Pick one that resonates and we'll start building it together. There's no wrong choice, and you can change your mind.</p>
          <div style={{display:"flex",flexDirection:"column",gap:14}}>
            {ideas.map((it,i)=>(
              <div key={i} style={{background:C.card,border:`1px solid ${C.line}`,borderRadius:14,padding:mobile?"16px":"18px 20px"}}>
                <div style={{fontWeight:600,fontSize:16,color:C.ink,marginBottom:8,letterSpacing:-0.2}}>{it.title}</div>
                {it.fit&&<p style={{fontSize:13.5,color:C.body,lineHeight:1.55,margin:"0 0 10px"}}>{it.fit}</p>}
                {it.step&&<div style={{fontSize:13,color:C.ink,background:"#faf8f5",border:`1px solid ${C.line}`,borderRadius:9,padding:"9px 11px",marginBottom:8,lineHeight:1.5}}><strong style={{fontWeight:600}}>First step:</strong> {it.step}</div>}
                {it.effort&&<div style={{fontSize:12.5,color:C.muted,marginBottom:12}}>{it.effort}</div>}
                <button onClick={()=>onStart(null,`I want to work on this: ${it.title}`)} style={{display:"inline-flex",alignItems:"center",gap:6,background:AB,border:`1px solid ${ABL}`,borderRadius:9999,padding:"9px 16px",color:A,fontWeight:600,fontSize:13.5,cursor:"pointer",fontFamily:F}}>Start this with Aiveree →</button>
              </div>
            ))}
          </div>
          <button onClick={()=>setIdeas(null)} style={{marginTop:18,background:"transparent",border:`1px solid ${C.line}`,borderRadius:9999,padding:"10px 18px",fontSize:13,color:C.body,cursor:"pointer",fontFamily:F}}>Start over</button>
        </>)}
      </div>
    </div>
  );
}

// ─── AIVEREE IDENTITY (concept brand: DM Sans / Manrope · sage-green / cream) ──
const AIV_HOME_CSS=`
@import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Manrope:wght@400;500;600;700&display=swap');
.aiv{--paper:#f7f5f0;--white:#fffefa;--ink:#26342d;--green:#263c32;--muted:#656e65;--line:#d5d9cf;--soft:#e7ebe2;--cream:#ebe7d9;background:var(--paper);color:var(--ink);font:16px/1.65 'DM Sans',Arial,sans-serif;min-height:100vh;-webkit-font-smoothing:antialiased;}
.aiv *{box-sizing:border-box;}
.aiv button,.aiv input,.aiv select{font:inherit;}
.aiv a{color:inherit;text-decoration:none;}
.aiv button{cursor:pointer;color:inherit;background:none;border:0;}
.aiv :focus-visible{outline:3px solid #b08450;outline-offset:4px;}
.aiv h1,.aiv h2,.aiv h3,.aiv p{margin-top:0;}
.aiv em{font-family:Georgia,serif;font-style:italic;font-weight:400;color:#687962;}
.aiv .wrap{max-width:1280px;margin:0 auto;}
.aiv .eyebrow{font-size:12px;letter-spacing:1.6px;font-weight:600;margin:0 0 22px;text-transform:uppercase;}
.aiv .small{font-size:13px;line-height:1.7;color:var(--muted);}
.aiv .button{display:inline-flex;justify-content:center;align-items:center;min-height:50px;padding:12px 24px;border:1px solid var(--green);font-size:14px;font-weight:500;transition:background .2s,color .2s;}
.aiv .button:hover{background:#526454;color:#fff;}
.aiv .button.dark{background:var(--green);color:var(--white);}
.aiv .button.cream{background:var(--cream);color:var(--green);border-color:var(--cream);}
.aiv .button.full{width:100%;}
.aiv .text-link{font-size:14px;border:0;border-bottom:1px solid currentColor;padding:0 0 4px;display:inline-block;}
.aiv .text-link:hover{color:#7b694c;}
.aiv .coming{display:inline-block;font-size:11px;letter-spacing:1.2px;text-transform:uppercase;color:#7b694c;border:1px solid #cbb79a;border-radius:999px;padding:4px 11px;}
/* header */
.aiv header{height:88px;display:flex;align-items:center;justify-content:space-between;gap:24px;padding:0 5%;border-bottom:1px solid var(--line);background:#f7f5f0f2;position:sticky;top:0;z-index:20;backdrop-filter:blur(12px);}
.aiv .brand{display:flex;align-items:center;gap:12px;font:500 22px Manrope,sans-serif;letter-spacing:4px;}
.aiv .brand svg{width:30px;height:34px;fill:none;stroke:currentColor;stroke-width:1.7;}
.aiv .brand svg .star{fill:currentColor;stroke:none;}
.aiv nav{display:flex;gap:26px;font-size:14px;}
.aiv .menu-button{display:none;}
/* hero */
.aiv .hero{display:grid;grid-template-columns:1fr 1fr;min-height:600px;}
.aiv .hero-copy{padding:70px 8% 54px;}
.aiv .hero h1{font:400 clamp(44px,4.6vw,74px)/1.08 Manrope,sans-serif;letter-spacing:-2.6px;margin-bottom:24px;}
.aiv .hero-description{font-size:18px;max-width:30em;color:#526052;line-height:1.7;}
.aiv .hero-actions{display:flex;gap:22px;align-items:center;margin:30px 0;flex-wrap:wrap;}
.aiv .hero-note{font-size:13px;color:var(--muted);margin-top:34px;}
.aiv .engine-front{background:#eef0e7;border-left:1px solid var(--line);padding:46px 8% 40px;display:flex;flex-direction:column;justify-content:center;}
.aiv .engine-front-top{display:flex;justify-content:space-between;font-size:11px;letter-spacing:1.4px;color:#6a7568;margin-bottom:22px;}
.aiv .engine-front h2{font:400 clamp(28px,2.6vw,38px)/1.12 Manrope,sans-serif;letter-spacing:-1.2px;margin-bottom:8px;}
.aiv .engine-front>p{color:var(--muted);margin-bottom:22px;font-size:15px;}
.aiv .engine-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;}
.aiv .engine-tile{text-align:left;border:1px solid #cdd4c6;background:#f7f8f3;padding:16px 16px 18px;transition:border-color .15s,background .15s;}
.aiv .engine-tile:hover{border-color:var(--green);background:#fff;}
.aiv .engine-tile strong{display:block;font:500 16px Manrope,sans-serif;letter-spacing:-.3px;margin-bottom:5px;}
.aiv .engine-tile span{font-size:13px;color:var(--muted);line-height:1.5;}
.aiv .engine-foot{margin-top:18px;}
.aiv .engine-note{font-size:12px;color:var(--muted);margin-top:16px;}
/* intro strip */
.aiv .intro-strip{display:grid;grid-template-columns:repeat(3,1fr);padding:26px 5%;border-block:1px solid var(--line);}
.aiv .intro-strip p{margin:0;padding:3px 8% 3px 0;border-right:1px solid var(--line);}
.aiv .intro-strip p:last-child{border:0;}
.aiv .intro-strip strong{font-size:15px;font-weight:500;display:block;}
.aiv .intro-strip span{font-size:13px;color:var(--muted);display:block;margin-top:4px;}
/* section */
.aiv .section{padding:84px 5%;}
.aiv .section h2{font:400 clamp(32px,3.2vw,50px)/1.16 Manrope,sans-serif;letter-spacing:-1.6px;margin-bottom:22px;}
.aiv .section h3{font:500 23px/1.3 Manrope,sans-serif;letter-spacing:-.5px;margin-bottom:14px;}
/* platform */
.aiv .platform{background:var(--green);color:var(--paper);display:grid;grid-template-columns:1fr 1fr;gap:9%;align-items:center;}
.aiv .platform .eyebrow{color:#b9c7b1;}
.aiv .platform-copy>p:not(.eyebrow){color:#d0d9cc;}
.aiv .workspace{background:var(--white);color:var(--ink);padding:24px 28px;box-shadow:0 25px 60px #10231744;}
.aiv .ws-top{display:flex;justify-content:space-between;font-size:11px;letter-spacing:1px;color:#6a7568;border-bottom:1px solid var(--line);padding-bottom:16px;margin-bottom:20px;}
.aiv .ws-item{display:flex;gap:12px;align-items:flex-start;padding:12px 0;border-bottom:1px solid #e8eae2;font-size:14px;}
.aiv .ws-icon{height:24px;width:24px;flex-shrink:0;border:1px solid #ccd4c4;display:grid;place-items:center;color:#6a7a61;font-size:12px;}
.aiv .ws-item small{display:block;color:var(--muted);font-size:12px;margin-top:3px;}
.aiv .ws-foot{display:flex;justify-content:space-between;font-size:11px;color:var(--muted);border-top:1px solid var(--line);padding-top:14px;margin-top:6px;}
/* club + paths */
.aiv .club-intro{display:grid;grid-template-columns:1.1fr 1fr;gap:10%;}
.aiv .club-intro .intro-text{color:var(--muted);padding-top:8px;}
.aiv .three-paths{display:grid;grid-template-columns:repeat(3,1fr);gap:4%;padding-top:10px;}
.aiv .three-paths article{border-top:1px solid #abb5a7;padding-top:22px;}
.aiv .path-label{display:block;font-size:12px;letter-spacing:2px;color:#69785f;margin-bottom:18px;}
.aiv .three-paths p{color:var(--muted);max-width:340px;}
/* club life */
.aiv .section-heading{display:flex;align-items:flex-end;justify-content:space-between;gap:40px;margin-bottom:30px;flex-wrap:wrap;}
.aiv .section-heading h2{margin-bottom:0;}
.aiv .section-heading>p{color:var(--muted);}
.aiv .club-life{display:grid;grid-template-columns:1.05fr 1fr;gap:6%;}
.aiv .club-life-image{position:relative;min-height:440px;background:#e4e6dc;overflow:hidden;}
.aiv .club-life-image img{width:100%;height:100%;position:absolute;object-fit:cover;object-position:30% center;}
.aiv .club-life-image span{position:absolute;bottom:22px;left:22px;padding:9px 13px;background:var(--paper);font-size:12px;letter-spacing:1px;}
.aiv .session-list article{padding:22px 0;border-top:1px solid var(--line);}
.aiv .session-list article:first-child{padding-top:0;border:0;}
.aiv .session-list p{color:var(--muted);margin-bottom:14px;}
.aiv .footnote{margin-top:22px;color:var(--muted);font-size:13px;}
/* clothing */
.aiv .clothing{background:#e9ece5;}
.aiv .looks-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:20px;margin-top:38px;}
.aiv .look-image{width:100%;aspect-ratio:2/3;background:#d5d9d1;overflow:hidden;}
.aiv .look-image img{width:100%;height:100%;object-fit:cover;transition:transform .5s;}
.aiv .look-card:hover .look-image img{transform:scale(1.04);}
.aiv .look-top{font-size:12px;letter-spacing:1px;margin:16px 0 8px;color:#626e60;}
.aiv .look-head{display:flex;justify-content:space-between;align-items:baseline;gap:10px;}
.aiv .look-head h3{font-size:20px;margin-bottom:6px;}
.aiv .look-head span{font-size:16px;white-space:nowrap;}
/* membership */
.aiv .membership-intro{max-width:690px;margin:0 auto 42px;text-align:center;}
.aiv .membership-intro>p:not(.eyebrow){color:var(--muted);}
.aiv .membership-grid{display:grid;grid-template-columns:1fr 1fr;max-width:1040px;margin:auto;gap:22px;}
.aiv .member-card{padding:38px;border:1px solid #bcc7b6;}
.aiv .member-card h3{font-size:28px;max-width:360px;}
.aiv .member-card ul{list-style:none;padding:0;margin:24px 0 30px;}
.aiv .member-card li{padding:12px 0 12px 24px;border-bottom:1px solid #d9ded2;position:relative;font-size:15px;}
.aiv .member-card li:before{content:'✓';position:absolute;left:0;color:#607456;}
.aiv .member-card.featured{background:var(--green);color:var(--paper);border-color:var(--green);}
.aiv .member-card.featured>p:not(.eyebrow){color:#c8d2c1;}
.aiv .member-card.featured li{border-color:#51624e;}
.aiv .member-card.featured li:before{color:#b9c6ac;}
.aiv .membership-note{max-width:950px;margin:24px auto 0;text-align:center;font-size:13px;color:var(--muted);}
/* faq + closing + footer */
.aiv .faq{display:grid;grid-template-columns:.85fr 1.15fr;gap:9%;border-top:1px solid var(--line);}
.aiv .faq details{padding:20px 0;border-bottom:1px solid var(--line);}
.aiv .faq summary{cursor:pointer;font-size:16px;font-weight:500;list-style:none;position:relative;padding-right:28px;}
.aiv .faq summary::-webkit-details-marker{display:none;}
.aiv .faq summary:after{content:'+';position:absolute;right:0;}
.aiv .faq details[open] summary:after{content:'\\2212';}
.aiv .faq details p{color:var(--muted);font-size:15px;margin:16px 0 0;}
.aiv .closing{text-align:center;padding:78px 5%;background:#dce3d4;}
.aiv .closing h2{font:400 clamp(42px,5vw,72px)/1.05 Manrope,sans-serif;letter-spacing:-2px;margin:0 0 30px;}
.aiv footer{background:#21352c;color:#d9e0d2;padding:48px 5% 24px;display:grid;grid-template-columns:1fr 1fr;gap:22px;}
.aiv .footer-brand{font:500 23px Manrope,sans-serif;letter-spacing:4px;}
.aiv footer p{font-size:14px;color:#afbfaa;margin-top:14px;}
.aiv .footer-links{display:flex;justify-content:flex-end;gap:24px;font-size:14px;flex-wrap:wrap;}
.aiv .footer-base{grid-column:1/-1;display:flex;justify-content:space-between;gap:24px;border-top:1px solid #52614e;padding-top:20px;margin-top:18px;font-size:12px;color:#aabd9f;flex-wrap:wrap;}
@media(prefers-reduced-motion:reduce){.aiv *{transition:none!important;}}
@media(max-width:1100px){.aiv nav{gap:16px;} .aiv .hero-actions{gap:16px;}}
@media(max-width:860px){
  .aiv .menu-button{display:block;font-size:14px;padding:10px;}
  .aiv nav{display:none;position:absolute;top:88px;left:0;right:0;background:var(--paper);padding:22px 6%;box-shadow:0 12px 15px #263c3215;flex-direction:column;font-size:16px;}
  .aiv nav.open{display:flex;}
  .aiv .hero,.aiv .platform,.aiv .club-intro,.aiv .three-paths,.aiv .club-life,.aiv .membership-grid,.aiv .faq,.aiv footer{grid-template-columns:1fr;}
  .aiv .engine-grid,.aiv .intro-strip,.aiv .looks-grid{grid-template-columns:1fr 1fr;}
  .aiv .hero-copy{padding:44px 6% 30px;} .aiv .engine-front{padding:34px 6% 34px;border-left:0;border-top:1px solid var(--line);}
  .aiv .section{padding:56px 6%;} .aiv .intro-strip p{border:0;padding-bottom:12px;}
  .aiv .three-paths p{max-width:none;} .aiv .footer-links{justify-content:flex-start;} .aiv .club-intro{gap:0;}
}
@media(max-width:520px){.aiv .engine-grid,.aiv .intro-strip,.aiv .looks-grid{grid-template-columns:1fr;}}
`;

const AIV_LOGO=(<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M5 34 20 5 35 34"/><path className="star" d="m20 17 3 7 7 3-7 3-3 7-3-7-7-3 7-3z"/></svg>);

function Homepage({onStart,mobile}){
  const[idea,setIdea]=useState("");
  const composerRef=useRef(null);
  const[ideaGen,setIdeaGen]=useState(false);
  const[menuOpen,setMenuOpen]=useState(false);
  if(ideaGen)return <IdeaGenerator onStart={onStart} onClose={()=>setIdeaGen(false)} mobile={mobile}/>;

  const start=()=>onStart(null);
  const nav=(id,e)=>{e.preventDefault();setMenuOpen(false);document.getElementById(id)?.scrollIntoView({behavior:"smooth"});};
  const ENGINES=[
    {k:"idea",t:"Develop an idea",d:"Shape the offer. Find a first test.",intent:"I want to develop an idea."},
    {k:"direction",t:"Find a direction",d:"Explore your options. Make a plan.",intent:"I want to find a new direction."},
    {k:"create",t:"Create something",d:"Build an outline. Begin a first draft.",intent:"I want to create something."},
    {k:"organise",t:"Get organised",d:"Break down the work. Choose a priority.",intent:"I want to get organised on a project."},
  ];

  return(
    <div className="aiv">
      <style>{AIV_HOME_CSS}</style>

      {/* nav */}
      <header>
        <a className="brand" href="#" onClick={e=>{e.preventDefault();window.scrollTo({top:0,behavior:"smooth"});}}>{AIV_LOGO}<span>AIVEREE</span></a>
        <nav className={menuOpen?"open":""}>
          <a href="#engines" onClick={e=>nav("engines",e)}>Explore the engines</a>
          <a href="#platform" onClick={e=>nav("platform",e)}>How it helps</a>
          <a href="#club" onClick={e=>nav("club",e)}>The club</a>
          <a href="#membership" onClick={e=>nav("membership",e)}>Membership</a>
          <button onClick={start} style={{textAlign:"left"}}>Sign in</button>
        </nav>
        <button className="button dark" style={{minHeight:44,padding:"10px 18px"}} onClick={start}>Start with AIVEREE</button>
        <button className="menu-button" aria-expanded={menuOpen} onClick={()=>setMenuOpen(o=>!o)}>Menu</button>
      </header>

      {/* hero */}
      <section className="hero" id="engines">
        <div className="hero-copy">
          <p className="eyebrow">Your ideas. Your goals. Your next step.</p>
          <h1>Turn what’s next<br/>into something <em>real.</em></h1>
          <p className="hero-description">Develop an idea, plan a career move, create something, or get organised — and leave with a first step you can actually use.</p>
          <div className="hero-actions">
            <button className="button dark" onClick={start}>Start with AIVEREE</button>
            <a className="text-link" href="#platform" onClick={e=>nav("platform",e)}>See what you can do</a>
          </div>
          <p className="hero-note">Practical support first. A community alongside you.</p>
        </div>
        <div className="engine-front">
          <div className="engine-front-top"><span>AIVEREE / YOUR WORKSPACE</span><span>LIVE</span></div>
          <h2>What would you like<br/>to work on?</h2>
          <p>Choose an engine. Start with what you need.</p>
          <div className="engine-grid">
            {ENGINES.map(e=>(
              <button key={e.k} className="engine-tile" onClick={()=>onStart(null,e.intent)}>
                <strong>{e.t}</strong><span>{e.d}</span>
              </button>
            ))}
          </div>
          <div className="engine-foot"><button className="text-link" onClick={()=>setIdeaGen(true)}>Not sure yet? Find a starting point.</button></div>
          <p className="engine-note">A useful first step, in minutes.</p>
        </div>
      </section>

      {/* intro strip */}
      <div className="intro-strip">
        <p><strong>Make it clearer.</strong><span>Explore your idea and the questions that matter.</span></p>
        <p><strong>Make it manageable.</strong><span>Turn a big goal into practical next steps.</span></p>
        <p><strong>Make something useful.</strong><span>Begin a plan, an outline or a first draft.</span></p>
      </div>

      {/* platform */}
      <section className="platform section" id="platform">
        <div className="platform-copy">
          <p className="eyebrow">The AIVEREE platform</p>
          <h2>From a starting thought<br/><em>to work you can use.</em></h2>
          <p>Bring something you want to move forward. AIVEREE helps you break it down, work through the details and turn a blank page into a useful first draft — real documents you can open and keep.</p>
          <div style={{marginTop:28}}><button className="button cream" onClick={start}>Start with AIVEREE</button></div>
        </div>
        <div className="workspace">
          <div className="ws-top"><span>AIVEREE / YOUR SPACE</span><span>EXAMPLE</span></div>
          <h3 style={{fontSize:22,lineHeight:1.35,marginBottom:16}}>Launch a small independent business</h3>
          <div className="ws-item"><div className="ws-icon">✓</div><div>Margin scan across 18 products<small>Done · every one clears £6+ net</small></div></div>
          <div className="ws-item"><div className="ws-icon">✓</div><div>A costed first-buy plan<small>Done · 4 pages, break-even at 31 units</small></div></div>
          <div className="ws-item"><div className="ws-icon">·</div><div>Supplier email, in your voice<small>Ready to review</small></div></div>
          <div className="ws-foot"><span>Illustrative example</span><span>Real work you can keep</span></div>
        </div>
      </section>

      {/* club intro */}
      <section className="section club-intro" id="club">
        <div><p className="eyebrow">This is AIVEREE Club</p><h2>Your work starts here.<br/><em>Your community grows with it.</em></h2><p style={{marginTop:4}}><span className="coming">Community in development</span></p></div>
        <div className="intro-text">
          <p>Come to AIVEREE for what you want to work on. The club gives you people to exchange experience with as your ideas take shape.</p>
          <p style={{marginTop:14,marginBottom:0}}>Share a draft, ask for a perspective or meet someone working towards a similar goal. Each person brings experience that can help someone else move forward.</p>
        </div>
      </section>

      {/* three paths */}
      <section className="three-paths section" style={{paddingTop:0}} aria-label="How the club fits together">
        <article><span className="path-label">BEGIN</span><h3>Give your idea a start.</h3><p>Use the AIVEREE platform to explore an idea, organise the work and create something you can use.</p><button className="text-link" onClick={start} style={{marginTop:8}}>Start with AIVEREE</button></article>
        <article><span className="path-label">BELONG</span><h3>Find your people.</h3><p>Shared working sessions, conversations and space to celebrate progress, however it looks for you.</p><a className="text-link" href="#together" onClick={e=>nav("together",e)} style={{marginTop:8,display:"inline-block"}}>Explore club life</a></article>
        <article><span className="path-label">REPRESENT</span><h3>Wear what feels like you.</h3><p>Considered clothing, exclusively for AIVEREE Club members. Wear it for the style and the sense of belonging.</p><a className="text-link" href="#clothing" onClick={e=>nav("clothing",e)} style={{marginTop:8,display:"inline-block"}}>Explore the clothing</a></article>
      </section>

      {/* together */}
      <section className="section together" id="together" style={{paddingTop:0}}>
        <div className="section-heading"><div><p className="eyebrow">Better in good company</p><h2>Make space.<br/><em>Meet people. Move forward.</em></h2></div><p>Small moments of connection make the club. Here’s what we’re planning.</p></div>
        <div className="club-life">
          <div className="club-life-image"><img src="/aiv/community.webp" alt="A café conversation with notebooks, coffee and an open laptop" loading="lazy"/><span>IDEAS ARE WELCOME HERE.</span></div>
          <div className="session-list">
            <article><p className="eyebrow">A regular working session</p><h3>The working hour</h3><p>Bring one thing you want to move forward. Spend a focused hour alongside other members.</p></article>
            <article><p className="eyebrow">A conversation that helps</p><h3>Coffee &amp; a next step</h3><p>Meet someone on a similar journey. Share a question, swap a perspective and leave with something to try.</p></article>
            <article><p className="eyebrow">Progress worth sharing</p><h3>Show what’s taking shape</h3><p>A first draft, a new direction, a small launch. Share when you’re ready and learn from each other.</p></article>
          </div>
        </div>
        <p className="footnote">Planned club activities. Sessions aren’t bookable yet.</p>
      </section>

      {/* clothing */}
      <section className="section clothing" id="clothing">
        <div className="section-heading"><div><p className="eyebrow">AIVEREE clothing</p><h2>Made for everyday life.<br/><em>Reserved for our members.</em></h2></div><div><p style={{color:"var(--muted)"}}>Quiet details. Relaxed silhouettes. Clothing with a place in your everyday.</p><p style={{marginTop:8}}><span className="coming">Collection in development</span></p></div></div>
        <div className="looks-grid">
          {[["The everyday hoodie","Soft neutrals","/aiv/coffee.webp"],["The active edit","Move and rest","/aiv/gym.webp"],["The city layer","Ecru & black","/aiv/city.webp"],["The work piece","Quiet focus","/aiv/work.webp"]].map((L,i)=>(
            <div className="look-card" key={i}>
              <div className="look-image"><img src={L[2]} alt={L[0]} loading="lazy"/></div>
              <div className="look-top">{L[1].toUpperCase()}</div>
              <div className="look-head"><h3>{L[0]}</h3></div>
              <p className="small" style={{minHeight:0}}>Exclusive to members when the collection launches.</p>
            </div>
          ))}
        </div>
        <p className="footnote">Styling concepts. Final pieces, prices and availability to be confirmed before launch.</p>
      </section>

      {/* membership */}
      <section className="membership section" id="membership">
        <div className="membership-intro"><p className="eyebrow">Your place in AIVEREE</p><h2>Join for what’s next.<br/><em>Stay for what it becomes.</em></h2><p>Start with the AIVEREE platform and its engines. Club membership comes with it: people to learn from, experiences to share and members-only clothing.</p><p style={{marginTop:16}}><span className="coming">Membership &amp; pricing to be confirmed</span></p></div>
        <div className="membership-grid">
          <article className="member-card"><p className="eyebrow">Monthly subscription</p><h3>Your everyday membership.</h3><p>Start with the platform. Find your place in the club.</p><ul><li>AIVEREE platform and engine access</li><li>Club community and working sessions</li><li>Exclusive access to buy AIVEREE clothing</li><li>Member pricing on the collection</li></ul><button className="button full" onClick={start}>Start with AIVEREE</button></article>
          <article className="member-card featured"><p className="eyebrow">Four-month subscription</p><h3>A commitment to your next chapter.</h3><p>Four months of AIVEREE, with a welcome piece to make it yours.</p><ul><li>All monthly membership benefits</li><li>Four months paid upfront</li><li>A welcome clothing item from the eligible collection</li><li>Choose your colour and size</li></ul><button className="button cream full" onClick={start}>Start with AIVEREE</button></article>
        </div>
        <p className="membership-note">AIVEREE clothing will be exclusive to active Club members. The platform and engines are live today; the club, membership and clothing are in development.</p>
      </section>

      {/* faq */}
      <section className="section faq">
        <div><p className="eyebrow">Clear from the start</p><h2>A few things<br/><em>you might be wondering.</em></h2></div>
        <div>
          <details open><summary>What can I do on AIVEREE today?</summary><p>Choose an engine and start: develop an idea, find a direction, create something or get organised. AIVEREE helps you turn it into a plan and real work you can keep.</p></details>
          <details><summary>Do I need a business idea to join?</summary><p>No. A creative project, a career change or a personal goal is a perfectly good starting point. You don’t need everything figured out.</p></details>
          <details><summary>What is AIVEREE Club?</summary><p>The community growing alongside the platform: people pursuing ideas and goals, with members-only clothing to come. The club, membership and clothing are in development.</p></details>
          <details><summary>Who will be able to buy AIVEREE clothing?</summary><p>The collection will be exclusive to active members. Everyone will be able to browse; buying will require membership. It isn’t on sale yet.</p></details>
        </div>
      </section>

      {/* closing */}
      <section className="closing"><p className="eyebrow">AIVEREE</p><h2>Something on your mind?<br/><em>Let’s give it a start.</em></h2><button className="button" onClick={start}>Start with AIVEREE</button></section>

      {/* footer */}
      <footer>
        <div><a className="footer-brand" href="#" onClick={e=>{e.preventDefault();window.scrollTo({top:0,behavior:"smooth"});}}>AIVEREE</a><p>A place to begin. Room to become.</p></div>
        <div className="footer-links"><a href="#engines" onClick={e=>nav("engines",e)}>Explore the engines</a><a href="#platform" onClick={e=>nav("platform",e)}>How it helps</a><a href="#club" onClick={e=>nav("club",e)}>The club</a><a href="#membership" onClick={e=>nav("membership",e)}>Membership</a></div>
        <div className="footer-base"><span>© AIVEREE</span><span>The platform is live. Club, membership and clothing are in development.</span></div>
      </footer>
    </div>
  );
}

// ─── AUTH SCREEN ──────────────────────────────────────────────────────────────
function AuthScreen({onAuth,prefilledIntel,mobile}){
  const[mode,setMode]=useState("signup");
  const[email,setEmail]=useState("");
  const[password,setPassword]=useState("");
  const[name,setName]=useState("");
  const[loading,setLoading]=useState(false);
  const[error,setError]=useState("");
  const is={padding:"12px 14px",background:"#fafafa",border:"1px solid #e8e8e8",borderRadius:10,color:"#000",fontSize:13,outline:"none",fontFamily:"Inter,sans-serif",width:"100%",fontWeight:300};
  const domColor=getDomainColor(prefilledIntel?.domain_id||"career");

  const submit=async()=>{
    if(!email||!password){setError("Please fill in all fields.");return;}
    if(mode==="signup"&&!name){setError("Please enter your name.");return;}
    setLoading(true);setError("");
    try{
      const data = mode==="signup"
        ? await signUpUser({name,email,password})
        : await signInUser({email,password});
      const authUser = data.user;
      if(!authUser?.id){
        setError(mode==="signup"?"Check your email to confirm your account, then sign in.":"Could not sign in.");
        setLoading(false);return;
      }
      const user={ id:authUser.id, email:authUser.email||email, name:(name||authUser.user_metadata?.name||email.split("@")[0]) };
      const intel={...prefilledIntel,name:user.name,onboarding_complete:true};
      saveLocalIntel(intel);saveCredits(FREE_CREDITS);
      onAuth(user,intel);
    }catch(err){
      setError(err.message||"Authentication failed.");
    }finally{ setLoading(false); }
  };

  const oauth=async(p)=>{
    setLoading(true);setError("");
    try{ await startOAuth(p); }
    catch(err){ setError(err.message||"Could not start sign-in."); setLoading(false); }
  };

  return(
    <div style={{minHeight:"100vh",background:"#fdfdfd",display:"flex",alignItems:"center",justifyContent:"center",padding:20}}>
      <div style={{width:"100%",maxWidth:380}}>
        <div style={{textAlign:"center",marginBottom:28}}>
          <div style={{width:44,height:44,borderRadius:12,background:"linear-gradient(135deg,#5b21b6,#a78bfa)",display:"inline-flex",alignItems:"center",justifyContent:"center",fontWeight:600,fontSize:14,color:"#fff",marginBottom:16,fontFamily:"Inter,sans-serif"}}>Ai</div>
          <h2 style={{fontFamily:"Inter,sans-serif",fontSize:22,fontWeight:300,color:"#000",marginBottom:6,letterSpacing:-0.3}}>{mode==="signup"?"Your team is ready.":"Welcome back."}</h2>
          <p style={{color:"#aaa",fontSize:13,fontWeight:300,fontFamily:"Inter,sans-serif"}}>{mode==="signup"?"Create your free account. 5 tasks included.":"Sign in to continue."}</p>
        </div>
        <div style={{display:"flex",flexDirection:"column",gap:8,marginBottom:16}}>
          {[{p:"Google",icon:"G"},{p:"Apple",icon:"🍎"},{p:"Microsoft",icon:"⊞"}].map(({p,icon})=>(
            <button key={p} onClick={()=>oauth(p)} disabled={loading} style={{width:"100%",padding:"12px",background:"#fff",border:"1px solid #e8e8e8",borderRadius:10,display:"flex",alignItems:"center",justifyContent:"center",gap:8,fontWeight:300,fontSize:13,color:"#000",cursor:loading?"not-allowed":"pointer",opacity:loading?0.6:1,fontFamily:"Inter,sans-serif"}}>
              <span style={{fontSize:16}}>{icon}</span>Continue with {p}
            </button>
          ))}
        </div>
        <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:16}}>
          <div style={{flex:1,height:1,background:"#efefef"}}/><span style={{color:"#ccc",fontSize:12,fontFamily:"Inter,sans-serif"}}>or</span><div style={{flex:1,height:1,background:"#efefef"}}/>
        </div>
        <div style={{display:"flex",flexDirection:"column",gap:8}}>
          {mode==="signup"&&<input value={name} onChange={e=>setName(e.target.value)} placeholder="Your name" style={is} onFocus={e=>e.target.style.borderColor=domColor} onBlur={e=>e.target.style.borderColor="#e8e8e8"}/>}
          <input value={email} onChange={e=>setEmail(e.target.value)} placeholder="Email" type="email" style={is} onFocus={e=>e.target.style.borderColor=domColor} onBlur={e=>e.target.style.borderColor="#e8e8e8"}/>
          <input value={password} onChange={e=>setPassword(e.target.value)} placeholder="Password" type="password" onKeyDown={e=>e.key==="Enter"&&submit()} style={is} onFocus={e=>e.target.style.borderColor=domColor} onBlur={e=>e.target.style.borderColor="#e8e8e8"}/>
          {error&&<div style={{color:"#dc2626",fontSize:12,fontFamily:"Inter,sans-serif"}}>{error}</div>}
          <button onClick={submit} disabled={loading} style={{padding:"12px",background:"#000",border:"none",borderRadius:9999,color:"#fff",fontWeight:500,fontSize:13,cursor:loading?"not-allowed":"pointer",opacity:loading?0.7:1,fontFamily:"Inter,sans-serif"}}>
            {loading?"Setting up your workspace...":mode==="signup"?"Create free account":"Sign in"}
          </button>
        </div>
        <div style={{textAlign:"center",marginTop:14}}>
          <span style={{color:"#bbb",fontSize:12,fontFamily:"Inter,sans-serif"}}>{mode==="signup"?"Already have an account? ":"Don't have an account? "}
            <button onClick={()=>setMode(mode==="signup"?"login":"signup")} style={{background:"none",border:"none",color:"#5b21b6",cursor:"pointer",fontSize:12,fontWeight:500,fontFamily:"Inter,sans-serif"}}>{mode==="signup"?"Log in":"Sign up free"}</button>
          </span>
        </div>
      </div>
    </div>
  );
}

// ─── ONBOARDING ───────────────────────────────────────────────────────────────
function Onboarding({selectedDomain,initialIdea,onComplete,mobile}){
  const domInfo=DOMAINS.find(d=>d.id===selectedDomain);
  const initMsg=selectedDomain
    ?`Hey, I'm Aiveree. You want to work on ${domInfo?.label?.toLowerCase()}. Tell me a bit more about your situation. What are you starting from, and what would success look like for you?`
    :"Hey, I'm Aiveree. What are you working toward right now? Tell me what's on your mind.";

  const[msgs,setMsgs]=useState([{role:"assistant",content:initMsg}]);
  const[inp,setInp]=useState("");
  const[busy,setBusy]=useState(false);
  const[complete,setComplete]=useState(false);
  const[pending,setPending]=useState(null);
  const[assembling,setAssembling]=useState(false);
  const[completeData,setCompleteData]=useState(null);
  const ref=useRef(null);
  const{speak,muted,toggleMute}=useTTS();
  const[suggestions,setSuggestions]=useState([]);
  // Reveal a reply progressively for a live, streamed-in feel.
  const revealTimer=useRef(null);
  const revealReply=(base,full,onDone)=>{
    if(revealTimer.current)clearInterval(revealTimer.current);
    let i=0;const step=Math.max(2,Math.round(full.length/70));
    setMsgs([...base,{role:"assistant",content:""}]);
    revealTimer.current=setInterval(()=>{
      i+=step;
      setMsgs([...base,{role:"assistant",content:full.slice(0,i)}]);
      if(i>=full.length){clearInterval(revealTimer.current);revealTimer.current=null;onDone&&onDone();}
    },22);
  };

  const OPTS=[[
    {emoji:"🚀",text:"I want to start a business or side hustle"},
    {emoji:"📈",text:"I want to grow a business I've already started"},
    {emoji:"🎬",text:"I want to build a YouTube channel or brand"},
    {emoji:"💼",text:"I want a better job or a career change"},
    {emoji:"🏠",text:"I have a housing or tenant issue"},
    {emoji:"💰",text:"I need to sort my finances"},
    {emoji:"💻",text:"I want to break into tech"},
  ],[
    {emoji:"⏰",text:"I don't have enough time"},
    {emoji:"💸",text:"I don't have the budget yet"},
    {emoji:"🤷",text:"I don't know where to start"},
    {emoji:"🔄",text:"I've tried before and it didn't work"},
    {emoji:"📚",text:"I need more skills or knowledge first"},
  ]];

  const uc=msgs.filter(m=>m.role==="user").length;
  const opts=!selectedDomain&&uc<OPTS.length?OPTS[uc]:[];

  useEffect(()=>{
    speak(initMsg);
  },[]);

  // If the visitor typed an idea on the homepage, seed the conversation with it.
  const seededRef=useRef(false);
  useEffect(()=>{
    if(initialIdea&&!seededRef.current){seededRef.current=true;send(initialIdea);}
  },[initialIdea]);// eslint-disable-line

  useEffect(()=>{ref.current?.scrollIntoView({behavior:"smooth"})},[msgs]);

  const send=async(ot)=>{
    const text=(ot||inp).trim();
    if(!text||busy)return;
    const next=[...msgs,{role:"user",content:text}];
    setMsgs(next);setInp("");setBusy(true);setSuggestions([]);
    try{
      const res=await apiFetch("/.netlify/functions/claude",{messages:next.map(m=>({role:m.role,content:m.content})),system:ONBOARDING_PROMPT,model:"claude-haiku-4-5"},{onboarding:true});
      const data=await res.json();
      let reply=data.content?data.content.filter(b=>b.type==="text").map(b=>b.text).join(""):"Hmm, something went wrong on my end. Mind trying that again?";
      // Pull out any tappable suggested replies the model offered.
      let sugg=[];
      const sm=reply.match(/\[SUGGESTIONS:([^\]]*)\]/i);
      if(sm){sugg=sm[1].split("|").map(s=>s.trim()).filter(Boolean).slice(0,4);reply=reply.replace(sm[0],"").trim();}
      if(reply.includes("[ONBOARDING_COMPLETE]")){
        reply=reply.replace("[ONBOARDING_COMPLETE]","").trim();
        const final=[...next,{role:"assistant",content:reply}];
        setBusy(false);setSuggestions([]);
        // Show the final message, then let the user move on when they're ready.
        revealReply(next,reply,()=>{speak(reply);setCompleteData({final,next});});
        return;
      }
      setBusy(false);
      revealReply(next,reply,()=>{setSuggestions(sugg);speak(reply);});
    }catch{setMsgs([...next,{role:"assistant",content:"Something went wrong. Please try again."}]);setBusy(false);}
  };

  // Assembling team animation
  if(assembling){
    const domainId=classifyGoal(msgs,selectedDomain);
    const dc=getDomainColor(domainId);
    const steps=["Reading your situation carefully...","Identifying what you need...","Briefing my team on your goal...","Your team is ready."];
    return(
      <div style={{minHeight:"100vh",background:"#fdfdfd",display:"flex",alignItems:"center",justifyContent:"center",padding:20}}>
        <div style={{maxWidth:420,width:"100%",textAlign:"center"}}>
          <div style={{width:52,height:52,borderRadius:14,background:"linear-gradient(135deg,#5b21b6,#a78bfa)",display:"inline-flex",alignItems:"center",justifyContent:"center",fontWeight:600,fontSize:18,color:"#fff",marginBottom:20,fontFamily:"Inter,sans-serif"}}>Ai</div>
          <h2 style={{fontFamily:"Inter,sans-serif",fontWeight:300,fontSize:mobile?20:26,color:"#000",marginBottom:8,letterSpacing:-0.3}}>Putting your team together.</h2>
          <p style={{color:"#aaa",fontSize:13,fontWeight:300,fontFamily:"Inter,sans-serif",marginBottom:28}}>Give me a moment.</p>
          <div style={{display:"flex",flexDirection:"column",gap:8,maxWidth:300,margin:"0 auto"}}>
            {steps.map((s,i)=>(
              <div key={i} style={{display:"flex",alignItems:"center",gap:10,padding:"9px 14px",background:"#fafafa",border:"1px solid #efefef",borderRadius:10,animation:`fadeIn .4s ease ${i*.6}s both`}}>
                <div style={{width:6,height:6,borderRadius:3,background:dc,animation:`pulse 1.4s ease ${i*.3}s infinite`,flexShrink:0}}/>
                <span style={{fontSize:12,color:"#777",fontFamily:"Inter,sans-serif",fontWeight:300}}>{s}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // Completion screen
  if(complete&&pending){
    const dc=getDomainColor(pending.domain_id);
    const de=getDomainEmoji(pending.domain_id);
    const dl=getDomainLabel(pending.domain_id);
    return(
      <div style={{minHeight:"100vh",background:"#fdfdfd",display:"flex",alignItems:"center",justifyContent:"center",padding:20}}>
        <div style={{maxWidth:460,width:"100%",textAlign:"center"}}>
          <div style={{width:56,height:56,borderRadius:14,background:`${dc}15`,border:`1px solid ${dc}30`,display:"inline-flex",alignItems:"center",justifyContent:"center",fontSize:24,marginBottom:18}}>{de}</div>
          <h2 style={{fontFamily:"Inter,sans-serif",fontWeight:300,fontSize:mobile?20:26,color:"#000",marginBottom:8,letterSpacing:-0.3}}>I've got everything I need.</h2>
          <p style={{color:"#666",fontSize:14,lineHeight:1.75,marginBottom:22,fontWeight:300,fontFamily:"Inter,sans-serif"}}>
            My team is briefed and ready to work on your <strong style={{color:dc,fontWeight:500}}>{dl.toLowerCase()}</strong> goals. Create your account and I'll have your first results waiting.
          </p>
          <button onClick={()=>onComplete(pending)} style={{width:"100%",background:"#000",border:"none",borderRadius:9999,padding:13,color:"#fff",fontWeight:500,fontSize:14,cursor:"pointer",fontFamily:"Inter,sans-serif",marginBottom:8}}>
            Create my account →
          </button>
          <p style={{color:"#ccc",fontSize:11,fontFamily:"Inter,sans-serif",fontWeight:300}}>Free · 5 tasks included · No credit card needed</p>
        </div>
      </div>
    );
  }

  const dc=domInfo?.color||"#5b21b6";

  return(
    <div style={{minHeight:"100vh",background:"#fdfdfd",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",padding:mobile?"18px 14px":"36px 20px"}}>
      <div style={{width:"100%",maxWidth:600}}>
        <div style={{textAlign:"center",marginBottom:20}}>
          <div style={{width:44,height:44,borderRadius:12,background:"linear-gradient(135deg,#5b21b6,#a78bfa)",display:"inline-flex",alignItems:"center",justifyContent:"center",fontWeight:600,fontSize:14,color:"#fff",marginBottom:12,fontFamily:"Inter,sans-serif"}}>Ai</div>
          <h2 style={{fontFamily:"Inter,sans-serif",fontWeight:300,fontSize:mobile?18:24,color:"#000",letterSpacing:-0.3,marginBottom:4}}>Aiveree</h2>
          <p style={{color:"#bbb",fontSize:12,fontWeight:300,fontFamily:"Inter,sans-serif"}}>Tell me what you're working toward.</p>
        </div>

        {/* Mute button */}
        <div style={{display:"flex",justifyContent:"flex-end",marginBottom:8}}>
          <button onClick={toggleMute} style={{background:"#f5f5f5",border:"1px solid #e5e5e5",borderRadius:9999,padding:"4px 12px",fontSize:11,color:"#666",cursor:"pointer",fontFamily:"Inter,sans-serif",display:"flex",alignItems:"center",gap:5}}>
            {muted?"🔇 Voice off":"🔊 Voice on"}
          </button>
        </div>

        {/* Chat */}
        <div style={{background:"#fff",border:"1px solid #e8e8e8",borderRadius:16,padding:mobile?14:20,marginBottom:10,boxShadow:"0 2px 16px rgba(0,0,0,0.04)"}}>
          <div style={{display:"flex",flexDirection:"column",gap:11,maxHeight:mobile?260:340,overflowY:"auto",marginBottom:12}}>
            {msgs.map((m,i)=>(
              <div key={i} style={{display:"flex",justifyContent:m.role==="user"?"flex-end":"flex-start",alignItems:"flex-end",gap:8}}>
                {m.role==="assistant"&&<div style={{width:28,height:28,borderRadius:7,background:"linear-gradient(135deg,#5b21b6,#a78bfa)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:11,flexShrink:0,color:"#fff",fontWeight:600,fontFamily:"Inter,sans-serif"}}>Ai</div>}
                <div style={{maxWidth:"76%",background:m.role==="user"?"#000":"#f7f7f7",borderRadius:m.role==="user"?"16px 16px 3px 16px":"16px 16px 16px 3px",padding:"10px 13px",color:m.role==="user"?"#fff":"#000",fontSize:14,lineHeight:1.75,fontFamily:"Inter,sans-serif",fontWeight:300}}>
                  <MD text={m.content} dark={m.role==="user"}/>
                </div>
              </div>
            ))}
            {busy&&(
              <div style={{display:"flex",alignItems:"flex-end",gap:8}}>
                <div style={{width:28,height:28,borderRadius:7,background:"linear-gradient(135deg,#5b21b6,#a78bfa)",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>
                  <div style={{display:"flex",gap:2}}>{[0,1,2].map(i=><div key={i} style={{width:3,height:3,borderRadius:2,background:"#fff",animation:`pulse 1.2s ease ${i*.25}s infinite`}}/>)}</div>
                </div>
                <div style={{background:"#f7f7f7",borderRadius:"16px 16px 16px 3px",padding:"10px 13px",display:"flex",gap:4}}>{[0,1,2].map(i=><div key={i} style={{width:5,height:5,borderRadius:3,background:"#ccc",animation:`pulse 1.2s ease ${i*.25}s infinite`}}/>)}</div>
              </div>
            )}
            <div ref={ref}/>
          </div>
          <div style={{borderTop:"1px solid #f0f0f0",paddingTop:11,display:"flex",gap:7}}>
            <input value={inp} onChange={e=>setInp(e.target.value)} onKeyDown={e=>e.key==="Enter"&&!e.shiftKey&&send()} placeholder="Type your answer..."  autoFocus
              style={{flex:1,background:"#fafafa",border:"1px solid #e8e8e8",borderRadius:9,padding:"10px 13px",fontSize:14,color:"#000",outline:"none",fontFamily:"Inter,sans-serif",fontWeight:300}}
              onFocus={e=>e.target.style.borderColor=dc} onBlur={e=>e.target.style.borderColor="#e8e8e8"}/>
            <button onClick={()=>send()} disabled={busy||!inp.trim()} style={{background:"#000",border:"none",borderRadius:9,padding:"10px 16px",color:"#fff",fontWeight:500,cursor:busy||!inp.trim()?"not-allowed":"pointer",fontSize:13,opacity:busy||!inp.trim()?0.4:1,fontFamily:"Inter,sans-serif"}}>→</button>
          </div>
        </div>

        {/* Onboarding done — user presses Continue when they've read the final message */}
        {completeData&&(
          <div style={{textAlign:"center",marginTop:16}}>
            <button onClick={()=>{
              const cd=completeData;setCompleteData(null);setAssembling(true);
              setTimeout(()=>{
                const domainId=classifyGoal(cd.final,selectedDomain);
                const goal=cd.next.filter(m=>m.role==="user").map(m=>m.content).join(" | ");
                setPending({goal,domain_id:domainId,onboarding_complete:true,conversation:cd.final,created_at:new Date().toISOString()});
                setComplete(true);setAssembling(false);
              },3000);
            }} style={{background:"#000",border:"none",borderRadius:9999,padding:"13px 30px",color:"#fff",fontWeight:600,fontSize:15,cursor:"pointer",fontFamily:"Inter,sans-serif"}}>I'm ready →</button>
            <p style={{fontSize:12,color:"#bbb",marginTop:10,fontFamily:"Inter,sans-serif"}}>Take your time. Tap when you're ready and I'll put your team together.</p>
          </div>
        )}

        {/* Quick options / suggested replies */}
        {(()=>{
          const chips=suggestions.length?suggestions.map(t=>({text:t})):opts;
          if(busy||chips.length===0)return null;
          return(
          <div>
            <div style={{fontSize:10,color:"#ccc",textTransform:"uppercase",letterSpacing:1.5,marginBottom:8,textAlign:"center",fontFamily:"Inter,sans-serif"}}>{suggestions.length?"Or tap a reply":"Or pick one"}</div>
            <div style={{display:"grid",gridTemplateColumns:mobile?"1fr":"1fr 1fr",gap:6}}>
              {chips.map(s=>(
                <button key={s.text} onClick={()=>send(s.text)} style={{background:"#fff",border:"1px solid #e8e8e8",borderRadius:10,padding:"10px 13px",fontSize:12,color:"#444",cursor:"pointer",textAlign:"left",lineHeight:1.55,display:"flex",gap:8,alignItems:"flex-start",fontFamily:"Inter,sans-serif",fontWeight:300}}
                  onMouseEnter={e=>{e.currentTarget.style.borderColor=dc;e.currentTarget.style.background="#fafafa";}}
                  onMouseLeave={e=>{e.currentTarget.style.borderColor="#e8e8e8";e.currentTarget.style.background="#fff";}}>
                  {s.emoji&&<span style={{fontSize:14,flexShrink:0}}>{s.emoji}</span>}<span>{s.text}</span>
                </button>
              ))}
            </div>
          </div>
          );
        })()}
      </div>
    </div>
  );
}

// ─── CREDIT GATE ──────────────────────────────────────────────────────────────
function CreditGate({onClose}){
  return(
    <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.35)",zIndex:2000,display:"flex",alignItems:"center",justifyContent:"center",padding:20,backdropFilter:"blur(8px)"}}>
      <div style={{background:"#fff",border:"1px solid #e8e8e8",borderRadius:18,padding:28,maxWidth:400,width:"100%",textAlign:"center"}}>
        <div style={{fontSize:34,marginBottom:12}}>⚡</div>
        <h2 style={{fontFamily:"Inter,sans-serif",fontWeight:300,fontSize:22,color:"#000",marginBottom:7,letterSpacing:-0.3}}>Free tasks used</h2>
        <p style={{color:"#777",fontSize:13,lineHeight:1.75,marginBottom:20,fontWeight:300,fontFamily:"Inter,sans-serif"}}>Upgrade to keep your team working. Unlimited tasks from £10 a month.</p>
        <div style={{background:"#fafafa",border:"1px solid #efefef",borderRadius:10,padding:"12px 16px",marginBottom:18,textAlign:"left"}}>
          {["Unlimited tasks every month","All workspaces — Finance, Health, Tech, and more","Workspace saved across all your devices","Aiveree checks in proactively via WhatsApp"].map((f,i)=>(
            <div key={i} style={{display:"flex",gap:8,alignItems:"center",marginBottom:i<3?8:0}}>
              <span style={{color:"#5b21b6",fontWeight:500,fontFamily:"Inter,sans-serif",fontSize:13}}>✓</span>
              <span style={{color:"#555",fontSize:12,fontWeight:300,fontFamily:"Inter,sans-serif"}}>{f}</span>
            </div>
          ))}
        </div>
        <button style={{width:"100%",background:"#000",border:"none",borderRadius:9999,padding:12,color:"#fff",fontWeight:500,fontSize:13,cursor:"pointer",marginBottom:8,fontFamily:"Inter,sans-serif"}}>Upgrade — from £10/month</button>
        <button onClick={onClose} style={{background:"none",border:"none",color:"#bbb",cursor:"pointer",fontSize:12,fontFamily:"Inter,sans-serif"}}>Maybe later</button>
      </div>
    </div>
  );
}

// ─── CAPABILITY RUNNER ────────────────────────────────────────────────────────
function CapabilityRunner({cap,intel,domainColor,onClose,onCreditUsed,credits}){
  const[taskInput,setTaskInput]=useState("");
  const[output,setOutput]=useState("");
  const[loading,setLoading]=useState(false);
  const[started,setStarted]=useState(cap.auto);
  const{speak}=useTTS();

  useEffect(()=>{if(cap.auto)runTask("");},[]);

  const runTask=async(input)=>{
    if(credits<=0)return;
    setLoading(true);setOutput("");setStarted(true);
    const nc=credits-1;saveCredits(nc);onCreditUsed(nc);
    try{
      const system=DOMAIN_PROMPT.replace("{DOMAIN}",getDomainLabel(intel.domain_id)).replace("{GOAL}",intel.goal||"");
      const userPrompt=`User goal: ${intel.goal||""}\n\n${cap.prompt}${input?`\n\nAdditional context provided: ${input}`:""}`;
      const res=await apiFetch("/.netlify/functions/claude",{messages:[{role:"user",content:userPrompt}],system,useSearch:true});
      if(res.status===402){setOutput("You've used all your free tasks for now. They refresh daily.");saveCredits(0);onCreditUsed(0);setLoading(false);return;}
      const data=await res.json();
      // Reconcile with the server's authoritative balance (profiles.credits).
      if(typeof data.credits_remaining==="number"){saveCredits(data.credits_remaining);onCreditUsed(data.credits_remaining);}
      const text=data.content?data.content.filter(b=>b.type==="text").map(b=>b.text).join("\n\n"):"";
      setOutput(text||("⚠️ "+(data.detail||data.error||"Something went wrong. Please try again.")));
      // Speak a brief summary
      speak(`Here's what my team found for you.`);
    }catch{setOutput("Something went wrong. Please try again.");}
    setLoading(false);
  };

  return(
    <div style={{background:"#fff",border:`1px solid ${domainColor}20`,borderRadius:14,padding:16,marginBottom:16}}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12}}>
        <div style={{display:"flex",alignItems:"center",gap:9}}>
          <span style={{fontSize:18}}>{cap.icon}</span>
          <div style={{fontFamily:"Inter,sans-serif",fontWeight:500,fontSize:13,color:"#000"}}>{cap.label}</div>
        </div>
        <button onClick={onClose} style={{background:"#f5f5f5",border:"1px solid #e5e5e5",borderRadius:7,width:26,height:26,cursor:"pointer",fontSize:13,color:"#777"}}>×</button>
      </div>

      {!cap.auto&&!started&&(
        <div>
          <div style={{fontSize:12,color:"#777",marginBottom:7,fontFamily:"Inter,sans-serif",fontWeight:300}}>{cap.inputLabel}</div>
          <textarea value={taskInput} onChange={e=>setTaskInput(e.target.value)} placeholder={cap.inputLabel} rows={3}
            style={{width:"100%",background:"#fafafa",border:"1px solid #e8e8e8",borderRadius:9,padding:"10px 12px",fontSize:12,color:"#000",outline:"none",fontFamily:"Inter,sans-serif",fontWeight:300,resize:"vertical",boxSizing:"border-box"}}
            onFocus={e=>e.target.style.borderColor=domainColor} onBlur={e=>e.target.style.borderColor="#e8e8e8"}/>
          <button onClick={()=>runTask(taskInput)} disabled={!taskInput.trim()} style={{marginTop:8,background:"#000",border:"none",borderRadius:9999,padding:"9px 20px",color:"#fff",fontWeight:500,fontSize:12,cursor:!taskInput.trim()?"not-allowed":"pointer",opacity:!taskInput.trim()?0.4:1,fontFamily:"Inter,sans-serif"}}>
            Get results →
          </button>
        </div>
      )}

      {loading&&(
        <div style={{padding:"20px 0",textAlign:"center"}}>
          <div style={{display:"flex",justifyContent:"center",gap:5,marginBottom:9}}>{[0,1,2].map(i=><div key={i} style={{width:7,height:7,borderRadius:4,background:domainColor,animation:`pulse 1.2s ease ${i*.3}s infinite`}}/>)}</div>
          <div style={{color:"#bbb",fontSize:12,fontFamily:"Inter,sans-serif",fontWeight:300}}>My team is working on this for you...</div>
        </div>
      )}

      {!loading&&output&&(
        <div>
          <div style={{fontSize:14,color:"#333",lineHeight:1.85,fontWeight:300,fontFamily:"Inter,sans-serif"}}><MD text={output}/></div>
          <div style={{display:"flex",gap:7,marginTop:12}}>
            <button onClick={()=>navigator.clipboard.writeText(output)} style={{background:"#f5f5f5",border:"1px solid #e5e5e5",borderRadius:9999,padding:"5px 12px",fontSize:11,color:"#444",cursor:"pointer",fontFamily:"Inter,sans-serif"}}>Copy</button>
            <button onClick={()=>downloadText(`${safeFileName(cap.label,"aiveree-deliverable")}.md`,output)} style={{background:"#f5f5f5",border:"1px solid #e5e5e5",borderRadius:9999,padding:"5px 12px",fontSize:11,color:"#444",cursor:"pointer",fontFamily:"Inter,sans-serif"}}>Download</button>
            {!cap.auto&&<button onClick={()=>{setOutput("");setStarted(false);setTaskInput("");}} style={{background:"#f5f5f5",border:"1px solid #e5e5e5",borderRadius:9999,padding:"5px 12px",fontSize:11,color:"#444",cursor:"pointer",fontFamily:"Inter,sans-serif"}}>Run again</button>}
            <button onClick={onClose} style={{background:`${domainColor}10`,border:`1px solid ${domainColor}20`,borderRadius:9999,padding:"5px 12px",fontSize:11,color:domainColor,cursor:"pointer",fontWeight:500,fontFamily:"Inter,sans-serif"}}>Done</button>
          </div>
        </div>
      )}
    </div>
  );
}

// Download any text deliverable as a Markdown file the user can keep.
function downloadText(filename, text){
  try{
    const blob=new Blob([text||""],{type:"text/markdown"});
    const url=URL.createObjectURL(blob);
    const a=document.createElement("a");
    a.href=url;a.download=filename;document.body.appendChild(a);a.click();
    setTimeout(()=>{URL.revokeObjectURL(url);a.remove();},0);
  }catch{}
}
const safeFileName=(s,fallback)=>((s||"").replace(/[^\w -]/g,"").trim().slice(0,60)||fallback);

// ─── COMMAND DECK VISUAL LANGUAGE ─────────────────────────────────────────────
// Dark "command deck" tokens + animations from the Claude Design handoff (2b).
// Type system: Sora (numbers/headings) · Instrument Sans (body) · Martian Mono (labels).
const DECK_SANS="'Instrument Sans',ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif";
const DECK_DISP="'Sora',ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif";
const DECK_MONO="'Martian Mono',ui-monospace,SFMono-Regular,Menlo,monospace";
const DECK_ANIM=`
@import url('https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600&family=Sora:wght@400;500;600&family=Martian+Mono:wght@400;500&display=swap');
@keyframes deckBreathe{0%,100%{transform:scale(1);opacity:.92}50%{transform:scale(1.06);opacity:1}}
@keyframes deckHalo{0%,100%{transform:scale(1);opacity:.5}50%{transform:scale(1.18);opacity:.15}}
@keyframes deckBlip{0%,100%{opacity:.35}50%{opacity:1}}
@keyframes deckSweep{0%{transform:translateX(-100%)}100%{transform:translateX(320%)}}
@media (prefers-reduced-motion:reduce){.deck-anim{animation:none!important}}
`;

// ─── COMMAND CENTRE ───────────────────────────────────────────────────────────
function CommandCentre({intel,user,mobile,onNewProject,credits,onCreditUsed,onAct}){
  const domainId=intel.domain_id||"business";
  const dc=getDomainColor(domainId);
  const de=getDomainEmoji(domainId);
  const dl=getDomainLabel(domainId);
  const caps=CAPABILITIES[domainId]||CAPABILITIES.business;

  const[dash,setDash]=useState(null);
  const[dashLoading,setDashLoading]=useState(false);
  const[activeCap,setActiveCap]=useState(null);
  const[showCreditGate,setShowCreditGate]=useState(false);
  const[wsState,setWsState]=useState({});// {idx:{status,result}}
  const[viewingWs,setViewingWs]=useState(null);// idx being viewed
  const[memories,setMemories]=useState(null);// real "what Aiveree remembers" data
  const wsStartedRef=useRef(false);
  const initGreet=`Hi ${user?.name||"there"}! I've read everything you shared and briefed my team. ${de} Let's get to work. Tap anything below, or just ask me directly.`;
  const[chatMsgs,setChatMsgs]=useState([{role:"assistant",content:initGreet}]);
  const[chatInp,setChatInp]=useState("");
  const[chatBusy,setChatBusy]=useState(false);
  const[chatOpen,setChatOpen]=useState(false);
  const chatRef=useRef(null);
  const{speak,muted,toggleMute,stop}=useTTS();

  const handleVoiceResult=useCallback((text)=>{setChatInp(text);},[]);
  const{listening,interim,start:startListening,stop:stopListening,supported:voiceSupported}=useVoiceInput(handleVoiceResult);

  const timeOfDay=new Date().getHours();
  const gr=timeOfDay<12?"Good morning":timeOfDay<17?"Good afternoon":"Good evening";

  // Speak the greeting once the workspace has actually loaded, not during loading.
  const greetedRef=useRef(false);
  const sayGreeting=()=>{if(!greetedRef.current){greetedRef.current=true;speak(initGreet);}};
  useEffect(()=>{if(dash)sayGreeting();},[dash]);// eslint-disable-line
  useEffect(()=>{const t=setTimeout(sayGreeting,6000);return()=>clearTimeout(t);},[]);// eslint-disable-line
  // Silence this workspace's voice the moment we leave it (e.g. switching workspace),
  // so its greeting can never overlap the next workspace's.
  useEffect(()=>()=>stop(),[]);// eslint-disable-line

  // Load the real "what Aiveree remembers" data (same source as the Memory tab).
  useEffect(()=>{
    if(!user?.id){setMemories([]);return;}
    listMemories(6).then(m=>setMemories(Array.isArray(m)?m:[])).catch(()=>setMemories([]));
  },[user?.id]);

  // Auto-send when voice result arrives
  useEffect(()=>{
    if(chatInp&&!chatBusy&&listening===false&&interim===""){
      // Small delay to let user see what was transcribed
    }
  },[chatInp,interim,listening]);

  // Build adaptive operational environment
  useEffect(()=>{
    if(!intel?.goal||dash||dashLoading)return;
    const ck=`dash3_${domainId}_${(intel.goal||"").slice(0,20).replace(/\W/g,"_")}`;
    const cached=sessionStorage.getItem(ck);
    if(cached){try{setDash(JSON.parse(cached));return}catch{}}
    (async()=>{
      setDashLoading(true);
      const uid=user?.id;
      // First: try to load a remembered dashboard so structure stays stable
      if(uid){
        try{
          const lr=await apiFetch("/.netlify/functions/workstreams",{action:"load_dashboard",user_id:uid,goal:intel.goal});
          const ld=await lr.json();
          if(ld.dashboard){
            setDash(ld.dashboard);
            sessionStorage.setItem(ck,JSON.stringify(ld.dashboard));
            setDashLoading(false);
            return;
          }
        }catch{}
      }
      try{
        const emphasis={
          career:"opportunities, application momentum, interview prep, salary trajectory, response tracking. Confidence rebuilding.",
          business:"validation, positioning, outreach, execution bottlenecks, momentum maintenance.",
          grow:"channels, content cadence, audience growth, conversion, consistency.",
          side:"validation, first customers, time-efficient execution, momentum despite limited hours.",
          housing:"deadlines, rights, risks, documents, legal clarity. Calmer and more protective tone.",
          finance:"clarity, prioritisation, protective framing, concrete next steps.",
          health:"sustainable habits, gentle accountability, non-judgmental tone.",
          tech:"learning path, building momentum, portfolio, practical application."
        }[domainId]||"momentum, clarity, operational support";

        const prompt=`You are Aiveree building this user's adaptive operational workspace. This is NOT a generic dashboard. It must feel like the environment reorganised itself around THEIR specific situation.

USER GOAL: ${intel.goal}
DOMAIN: ${dl}
DOMAIN EMPHASIS (surface these themes): ${emphasis}
STATUS: New user, just onboarded. This is their first session — so Active Workstreams and Quiet Progress reflect what your team has STARTED on their behalf since they signed up (you are proactive — work began immediately).

Generate ONLY valid JSON, no markdown:

{
  "momentum": {
    "headline": "A calm chief-of-staff briefing. 2 sentences. Reference their ACTUAL goal specifically. State where things stand and what is moving. Warm, composed, never hype. Like a trusted operator updating them.",
    "score": 0.5,
    "label": "Just getting started",
    "focus": "their single primary focus right now, 4-6 words"
  },
  "next_best_action": {
    "text": "ONE specific sentence. The single highest-leverage thing they could do right now, specific to their goal. Not a category — a concrete action. If something can be prepared for them, say you have already started it.",
    "cta": "short button label, 2-4 words",
    "why": "one short phrase on why this matters most right now"
  },
  "active_workstreams": [
    {"title": "short title of work in motion", "status": "in_progress", "detail": "what specifically is happening, referencing their goal", "meta": "Started just now"}
  ],
  "open_loops": [
    {"title": "a decision or input needed from them", "detail": "calm, low-pressure framing of what would help", "type": "decision"}
  ],
  "quiet_progress": [
    {"icon": "single relevant emoji", "text": "a genuinely useful, specific insight or piece of preparatory thinking about their goal that gives them real value or something to learn — never a claim to have accessed live data, prices, or tools you do not actually have"}
  ],
  "suggested_capabilities": [
    {"id": "cap1", "label": "specific action button text", "icon": "emoji", "description": "one sentence explaining what this does for their goal"}
  ]
}

Requirements:
- 3 active_workstreams, specific to their goal and domain
- 2 open_loops, framed calmly as things that would help — never as pressure
- 3 quiet_progress items — each a genuinely useful, honest insight or consideration for their goal that delivers real value or teaches them something. Do NOT fabricate live-data actions (e.g. "monitoring current prices", "cross-referencing a data feed") that are not actually happening. Real and specific, not theatre.
- suggested_capabilities: 5 specific actions THEY SHOULD TAKE based on their goal, NOT generic domain buttons. Example: if goal is "AI governance consultancy" → ["Research target clients", "Build case studies", "Draft service offering", ...]. Make these CONCRETE and relevant.
- next_best_action is ONE action, deeply relevant. This is the most important field.
- Everything references what they ACTUALLY said. No generic filler. No hype. Calm operational tone throughout.`;

        const res=await apiFetch("/.netlify/functions/claude",{
          messages:[{role:"user",content:prompt}],
          system:"You build calm, adaptive operational workspaces for Aiveree. Return only valid JSON. The workspace must feel personally reorganised around the user's situation — not a template. Tone is composed, intelligent, operational. Never hype, never overwhelming. The Next Best Action is the centrepiece — make it one specific, behaviourally-relevant action. CRITICAL: suggested_capabilities must be 5 concrete, specific actions UNIQUE to their goal, not generic domain actions.",
          useSearch:false,
          billable:false
        });
        const data=await res.json();
        let t=data.content?data.content.filter(b=>b.type==="text").map(b=>b.text).join(""):"";
        t=t.replace(/```json|```/g,"").trim();
        const s=t.indexOf("{"),e=t.lastIndexOf("}");
        if(s!==-1&&e!==-1)t=t.slice(s,e+1);
        const p=JSON.parse(t);
        setDash(p);sessionStorage.setItem(ck,JSON.stringify(p));
        // Remember this dashboard so its structure stays stable next session
        if(uid){
          try{apiFetch("/.netlify/functions/workstreams",{action:"save_dashboard",user_id:uid,goal:intel.goal,dashboard:p});}catch{}
        }
      }catch{setDash({error:true});}
      setDashLoading(false);
    })();
  },[intel?.goal]);

  // ── REAL BACKGROUND WORK ENGINE ──
  // The work runs on the SERVER (run-workstreams-background) and is saved to the
  // database as each deliverable finishes, so it completes whether or not this
  // tab stays open. Here we: load anything already done, show the rest as in
  // progress, fire the server engine once, then poll the store for results.
  useEffect(()=>{
    if(!dash?.active_workstreams?.length||wsStartedRef.current)return;
    wsStartedRef.current=true;
    const uid=user?.id;
    const cacheKey=`ws_${domainId}_${(intel.goal||"").slice(0,20).replace(/\W/g,"_")}`;
    const total=dash.active_workstreams.length;
    let cancelled=false;

    const rowsToState=(rows)=>{const m={};(rows||[]).forEach(w=>{m[w.task_index]={status:w.status,result:w.result};});return m;};
    const allDone=(m)=>Object.keys(m).length>=total&&dash.active_workstreams.every((_,i)=>m[i]?.status==="complete");

    (async()=>{
      // 1. Already finished in a previous session? Use it and stop.
      if(uid){
        try{
          const lr=await apiFetch("/.netlify/functions/workstreams",{action:"load",user_id:uid,goal:intel.goal});
          const ld=await lr.json();
          const m=rowsToState(ld.workstreams);
          if(allDone(m)){setWsState(m);sessionStorage.setItem(cacheKey,JSON.stringify(m));return;}
          if(Object.keys(m).length)setWsState(m);// partial run in flight — show what's there
        }catch{}
      }else{
        const cached=sessionStorage.getItem(cacheKey);
        if(cached){try{const c=JSON.parse(cached);if(Object.keys(c).length>=total){setWsState(c);return;}}catch{}}
      }

      // 2. Show every unstarted workstream as in progress right away.
      setWsState(prev=>{const init={...prev};dash.active_workstreams.forEach((_,i)=>{if(!init[i])init[i]={status:"in_progress"};});return init;});

      if(!uid)return;

      // 3. Fire the server-side engine once. It upserts results as it goes, so a
      //    re-fire on reload simply refreshes a stuck/partial run (self-healing).
      apiFetch("/.netlify/functions/run-workstreams-background",{
        goal:intel.goal,
        workstreams:dash.active_workstreams.map((w)=>({title:w.title,detail:w.detail}))
      }).catch(()=>{});

      // 4. Poll the store for results until everything is complete (~4 min cap).
      for(let tries=0;tries<48&&!cancelled;tries++){
        await new Promise(r=>setTimeout(r,5000));
        if(cancelled)return;
        try{
          const lr=await apiFetch("/.netlify/functions/workstreams",{action:"load",user_id:uid,goal:intel.goal});
          const ld=await lr.json();
          const m=rowsToState(ld.workstreams);
          if(Object.keys(m).length){setWsState(m);sessionStorage.setItem(cacheKey,JSON.stringify(m));if(allDone(m))return;}
        }catch{}
      }
    })();

    return()=>{cancelled=true;};
  },[dash]);

  const sendChat=async(ot)=>{
    const text=(ot||chatInp).trim();
    if(!text||chatBusy)return;
    if(credits<=0){setShowCreditGate(true);return;}
    setChatOpen(true);
    stop();
    const next=[...chatMsgs,{role:"user",content:text}];
    setChatMsgs(next);setChatInp("");setChatBusy(true);

    // Speak "thinking" immediately so user knows she heard them
    const thinkingPhrases=["On it.","Got it, give me a moment.","Leave it with me.","I'm on this.","One moment."];
    speak(thinkingPhrases[Math.floor(Math.random()*thinkingPhrases.length)],true);

    const nc=credits-1;saveCredits(nc);onCreditUsed(nc);
    try{
      const system=DOMAIN_PROMPT.replace("{DOMAIN}",dl).replace("{GOAL}",intel.goal||"")
        +`\n\nUser name: ${user?.name||""}. Available capabilities: ${(caps||[]).map(c=>c.label).join(", ")}.`;
      const res=await apiFetch("/.netlify/functions/claude",{messages:next.map(m=>({role:m.role,content:m.content})),system,useSearch:true});
      if(res.status===402){setShowCreditGate(true);saveCredits(0);onCreditUsed(0);setChatBusy(false);return;}
      const data=await res.json();
      // Reconcile with the server's authoritative balance (profiles.credits).
      if(typeof data.credits_remaining==="number"){saveCredits(data.credits_remaining);onCreditUsed(data.credits_remaining);}
      const reply=data.content?data.content.filter(b=>b.type==="text").map(b=>b.text).join(""):("⚠️ "+(data.detail||data.error||"Something went wrong."));
      setChatMsgs([...next,{role:"assistant",content:reply}]);
      // Speak first 2 sentences as summary, rest is shown as text
      const sentences=reply.split(/(?<=[.!?])\s+/).slice(0,2).join(" ");
      speak(sentences,true);
    }catch{setChatMsgs([...next,{role:"assistant",content:"Something went wrong. Please try again."}]);}
    setChatBusy(false);
  };

  useEffect(()=>{chatRef.current?.scrollIntoView({behavior:"smooth"})},[chatMsgs]);

  if(dashLoading){
    return(
      <div style={{minHeight:"100vh",background:"#0b0912",display:"flex",alignItems:"center",justifyContent:"center",padding:20}}>
        <style>{DECK_ANIM}</style>
        <div style={{textAlign:"center",maxWidth:420}}>
          <div style={{position:"relative",width:132,height:132,margin:"0 auto 22px"}}>
            <div className="deck-anim" style={{position:"absolute",inset:0,borderRadius:"50%",background:"radial-gradient(circle,rgba(124,58,237,.45),rgba(124,58,237,0) 68%)",animation:"deckHalo 6s ease-in-out infinite"}}/>
            <div className="deck-anim" style={{position:"absolute",inset:26,borderRadius:"50%",background:"radial-gradient(circle at 34% 28%,#e9e4ff,#8b5cf6 42%,#4c1d95 78%,#2a0f5e)",boxShadow:"0 0 44px rgba(139,92,246,.55),inset 0 0 26px rgba(255,255,255,.22)",animation:"deckBreathe 5s ease-in-out infinite"}}/>
            <div style={{position:"absolute",inset:8,borderRadius:"50%",border:"1px solid rgba(167,139,250,.22)"}}/>
          </div>
          <h2 style={{fontFamily:DECK_DISP,fontWeight:600,fontSize:mobile?18:22,color:"#efedf5",marginBottom:9,letterSpacing:"-0.02em"}}>{gr}, {user?.name||"there"}.</h2>
          <p style={{color:"rgba(255,255,255,.42)",fontSize:13,lineHeight:1.7,marginBottom:22,fontFamily:DECK_SANS}}>Setting up your command deck and getting my team started on it.</p>
          <div style={{display:"flex",flexDirection:"column",gap:6,maxWidth:290,margin:"0 auto"}}>
            {["Reading your goal...","Briefing my team...","Starting the first workstreams...","Working out your next best move..."].map((s,i)=>(
              <div key={i} style={{display:"flex",alignItems:"center",gap:8,padding:"9px 13px",background:"#151021",border:"1px solid rgba(255,255,255,.07)",borderRadius:10}}>
                <div style={{width:5,height:5,borderRadius:3,background:"#a99df0",animation:`pulse 1.5s ease ${i*.4}s infinite`}}/>
                <span style={{fontSize:12,color:"rgba(255,255,255,.5)",fontFamily:DECK_SANS}}>{s}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const d=dash||{};
  const pct=Math.round((d.momentum?.score||0.42)*100);
  const streams=(d.active_workstreams||[]).map((w,i)=>({w,i,st:wsState[i]}));
  const doneStreams=streams.filter(x=>x.st?.status==="complete");
  const liveStreams=streams.filter(x=>x.st?.status!=="complete");
  const goalText=(intel?.goal||"").split(" | ")[0];
  const memItems=(intel?.goal||"").split(" | ").slice(1).filter(Boolean);
  // "What Aiveree remembers": prefer the live memory store; fall back to what
  // was shared at onboarding until the store has anything in it.
  const memRelDate=(s)=>{try{const days=Math.floor((Date.now()-new Date(s))/86400000);return days<=0?"TODAY":days===1?"YESTERDAY":days<7?`${days} DAYS AGO`:new Date(s).toLocaleDateString("en-GB",{day:"numeric",month:"short"}).toUpperCase();}catch{return"";}};
  const memRows=(memories&&memories.length>0)
    ? memories.map(m=>({text:m.content,tag:[(m.memory_type||"remembered").toUpperCase(),memRelDate(m.created_at)].filter(Boolean).join(" · ")}))
    : (memItems.length>0?memItems:[goalText]).filter(Boolean).map((t,i)=>({text:t,tag:(i===0&&memItems.length===0)?"YOUR GOAL":"FROM ONBOARDING"}));
  const caplist=(d.suggested_capabilities?.length>0?d.suggested_capabilities:caps)||[];
  const LAB={fontFamily:DECK_MONO,fontSize:10,lineHeight:1,letterSpacing:"0.12em",textTransform:"uppercase",color:"rgba(255,255,255,.35)"};
  const downloadAll=()=>doneStreams.forEach(({w,i})=>downloadText(`${safeFileName(w.title,"aiveree-deliverable")}.md`,wsState[i]?.result||""));

  return(
    <div style={{minHeight:"100vh",background:"#0b0912",color:"#efedf5",fontFamily:DECK_SANS}}>
      <style>{DECK_ANIM}</style>

      {showCreditGate&&<CreditGate onClose={()=>setShowCreditGate(false)}/>}

      {/* Active capability runner — overlay */}
      {activeCap&&(
        <div onClick={()=>setActiveCap(null)} style={{position:"fixed",inset:0,background:"rgba(6,4,12,0.72)",zIndex:1000,display:"flex",alignItems:"center",justifyContent:"center",padding:16,backdropFilter:"blur(4px)"}}>
          <div onClick={e=>e.stopPropagation()} style={{background:"#151021",border:"1px solid rgba(255,255,255,.1)",borderRadius:16,maxWidth:560,width:"100%",maxHeight:"84vh",overflow:"auto",padding:mobile?"18px 16px":"22px 24px",boxShadow:"0 24px 70px rgba(0,0,0,0.55)"}}>
            <CapabilityRunner cap={activeCap} intel={intel} domainColor="#7c3aed" onClose={()=>setActiveCap(null)} onCreditUsed={onCreditUsed} credits={credits}/>
          </div>
        </div>
      )}

      {/* Workstream / deliverable viewer — overlay */}
      {viewingWs!==null&&wsState[viewingWs]?.result&&(
        <div onClick={()=>setViewingWs(null)} style={{position:"fixed",inset:0,background:"rgba(6,4,12,0.72)",zIndex:1000,display:"flex",alignItems:"center",justifyContent:"center",padding:16,backdropFilter:"blur(4px)"}}>
          <div onClick={e=>e.stopPropagation()} style={{background:"#151021",border:"1px solid rgba(255,255,255,.1)",borderRadius:16,maxWidth:600,width:"100%",maxHeight:"84vh",overflow:"auto",padding:mobile?"20px 18px":"26px 28px",boxShadow:"0 24px 70px rgba(0,0,0,0.55)"}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:6,gap:12}}>
              <div>
                <div style={{...LAB,color:"#6ee7a8",marginBottom:6}}>Delivered · yours to keep</div>
                <h3 style={{fontSize:mobile?16:19,fontWeight:600,color:"#efedf5",margin:0,fontFamily:DECK_DISP,letterSpacing:"-0.01em"}}>{d.active_workstreams[viewingWs].title}</h3>
              </div>
              <button onClick={()=>setViewingWs(null)} style={{background:"#1c1630",border:"1px solid rgba(255,255,255,.12)",borderRadius:8,width:30,height:30,fontSize:16,color:"rgba(255,255,255,.6)",cursor:"pointer",flexShrink:0}}>×</button>
            </div>
            <div style={{fontSize:14,color:"rgba(255,255,255,.82)",lineHeight:1.7,fontFamily:DECK_SANS,marginTop:14}}><MD text={wsState[viewingWs].result} dark/></div>
            <div style={{display:"flex",gap:8,marginTop:20,flexWrap:"wrap"}}>
              <button onClick={()=>downloadText(`${safeFileName(d.active_workstreams[viewingWs].title,"aiveree-deliverable")}.md`,wsState[viewingWs].result)}
                style={{background:"transparent",border:"1px solid rgba(255,255,255,.18)",borderRadius:9999,padding:"11px 20px",fontSize:14,color:"rgba(255,255,255,.85)",fontWeight:500,cursor:"pointer",fontFamily:DECK_SANS}}>Download</button>
              <button onClick={()=>{const t=d.active_workstreams[viewingWs].title;setViewingWs(null);sendChat(`Take this further: ${t}`);}}
                style={{background:"#fff",border:"none",borderRadius:9999,padding:"11px 22px",fontSize:14,color:"#16141c",fontWeight:600,cursor:"pointer",fontFamily:DECK_SANS}}>Continue with Aiveree →</button>
            </div>
          </div>
        </div>
      )}

      {/* Chat drawer — the live conversation */}
      {chatOpen&&(
        <div style={{position:"fixed",top:0,right:0,bottom:0,width:mobile?"100%":420,maxWidth:"100%",zIndex:1100,background:"#0e0b17",borderLeft:"1px solid rgba(255,255,255,.1)",boxShadow:"-20px 0 60px rgba(0,0,0,0.5)",display:"flex",flexDirection:"column"}}>
          <div style={{padding:"14px 16px",borderBottom:"1px solid rgba(255,255,255,.07)",display:"flex",alignItems:"center",gap:11}}>
            <span className="deck-anim" style={{width:24,height:24,borderRadius:"50%",flexShrink:0,background:"radial-gradient(circle at 32% 28%,#ddd6fe,#7c3aed 60%,#3b1180)",animation:"deckBreathe 5s ease-in-out infinite"}}/>
            <div style={{flex:1}}>
              <div style={{fontFamily:DECK_DISP,fontWeight:600,fontSize:14,color:"#efedf5",letterSpacing:"-0.01em"}}>Aiveree</div>
              <div style={{...LAB,marginTop:3,color:"#a99df0"}}>{dl.toUpperCase()} · ONLINE</div>
            </div>
            <button onClick={toggleMute} style={{background:"none",border:"none",cursor:"pointer",fontSize:14,color:"rgba(255,255,255,.5)",padding:0}}>{muted?"🔇":"🔊"}</button>
            <button onClick={()=>setChatOpen(false)} style={{background:"#1c1630",border:"1px solid rgba(255,255,255,.12)",borderRadius:8,width:30,height:30,fontSize:16,color:"rgba(255,255,255,.6)",cursor:"pointer"}}>×</button>
          </div>
          <div style={{flex:1,overflowY:"auto",padding:"16px 14px 10px",display:"flex",flexDirection:"column",gap:11}}>
            {chatMsgs.map((m,i)=>(
              <div key={i} style={{display:"flex",justifyContent:m.role==="user"?"flex-end":"flex-start",alignItems:"flex-end",gap:7}}>
                {m.role==="assistant"&&<span style={{width:22,height:22,borderRadius:"50%",flexShrink:0,background:"radial-gradient(circle at 32% 28%,#ddd6fe,#7c3aed 60%,#3b1180)"}}/>}
                <div style={{maxWidth:"84%",background:m.role==="user"?"#16141c":"#fff",color:m.role==="user"?"#fff":"#26222e",border:m.role==="user"?"none":"1px solid #e6e3df",borderRadius:m.role==="user"?"16px 16px 4px 16px":"4px 16px 16px 16px",padding:"12px 15px",fontSize:14.5,lineHeight:1.6,fontFamily:DECK_SANS}}>
                  <MD text={m.content} dark={m.role==="user"}/>
                </div>
              </div>
            ))}
            {chatBusy&&(
              <div style={{display:"flex",alignItems:"flex-end",gap:7}}>
                <span style={{width:22,height:22,borderRadius:"50%",flexShrink:0,background:"radial-gradient(circle at 32% 28%,#ddd6fe,#7c3aed 60%,#3b1180)"}}/>
                <div style={{background:"#fff",border:"1px solid #e6e3df",borderRadius:"4px 16px 16px 16px",padding:"12px 15px",display:"flex",gap:4}}>{[0,1,2].map(i=><div key={i} style={{width:5,height:5,borderRadius:3,background:"#c9c3d2",animation:`pulse 1.2s ease ${i*.25}s infinite`}}/>)}</div>
              </div>
            )}
            <div ref={chatRef}/>
          </div>
          <div style={{padding:"12px 14px",borderTop:"1px solid rgba(255,255,255,.07)",background:"#0e0b17"}}>
            {listening&&(
              <div style={{display:"flex",alignItems:"center",justifyContent:"center",gap:8,padding:"6px 0 10px"}}>
                <div style={{display:"flex",alignItems:"center",gap:3}}>{[0,1,2,3,4].map(i=>(<div key={i} style={{width:3,borderRadius:3,background:"#a99df0",animation:`voiceBar 0.6s ease ${i*0.08}s infinite alternate`,minHeight:4,height:8+i*3}}/>))}</div>
                <span style={{fontSize:11,color:"#a99df0",fontFamily:DECK_SANS,fontWeight:500}}>Listening...</span>
                {interim&&<span style={{fontSize:11,color:"rgba(255,255,255,.4)",fontFamily:DECK_SANS,fontStyle:"italic",maxWidth:140,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{interim}</span>}
              </div>
            )}
            <div style={{display:"flex",gap:8,alignItems:"flex-end"}}>
              <textarea value={chatInp} onChange={e=>setChatInp(e.target.value)}
                onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();sendChat();}}}
                placeholder={listening?"Listening...":"Ask her anything, or tell her what changed…"} rows={2}
                style={{flex:1,background:"#151021",border:`1px solid ${listening?"#7c3aed":"rgba(255,255,255,.12)"}`,borderRadius:10,padding:"10px 12px",fontSize:14,color:"#efedf5",outline:"none",fontFamily:DECK_SANS,resize:"none",lineHeight:1.5}}/>
              <div style={{display:"flex",flexDirection:"column",gap:6,flexShrink:0}}>
                {voiceSupported&&(
                  <button onClick={()=>listening?stopListening():startListening()} style={{background:listening?"#7c3aed":"#1c1630",border:`1px solid ${listening?"#7c3aed":"rgba(255,255,255,.12)"}`,borderRadius:9,width:36,height:36,cursor:"pointer",fontSize:14,color:"#efedf5"}}>{listening?"⏹":"🎤"}</button>
                )}
                <button onClick={()=>sendChat()} disabled={chatBusy||(!chatInp.trim()&&!listening)} style={{background:"#7c3aed",border:"none",borderRadius:9,width:36,height:36,color:"#fff",fontWeight:600,cursor:chatBusy||(!chatInp.trim()&&!listening)?"not-allowed":"pointer",fontSize:16,opacity:chatBusy||(!chatInp.trim()&&!listening)?0.4:1,fontFamily:DECK_DISP}}>→</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ═══ DECK CARD ═══ */}
      <div style={{maxWidth:1440,margin:"0 auto",minHeight:"100vh",background:"#0b0912"}}>

        {/* top bar */}
        <div style={{display:"flex",alignItems:"center",gap:mobile?10:16,padding:mobile?"12px 16px":"14px 24px",borderBottom:"1px solid rgba(255,255,255,.07)",background:"#0e0b17",flexWrap:"wrap"}}>
          <span className="deck-anim" style={{width:20,height:20,borderRadius:"50%",background:"radial-gradient(circle at 32% 28%,#ddd6fe,#7c3aed 60%,#3b1180)",animation:"deckBreathe 5s ease-in-out infinite"}}/>
          <span style={{fontFamily:DECK_DISP,fontWeight:600,fontSize:15,letterSpacing:"-0.02em"}}>Aiveree</span>
          {!mobile&&<span style={{width:1,height:18,background:"rgba(255,255,255,.1)"}}/>}
          {!mobile&&<span style={{...LAB,color:"#a99df0"}}>{dl.toUpperCase()}</span>}
          <span style={{flex:1}}/>
          <span style={{...LAB,color:"rgba(255,255,255,.6)",border:"1px solid rgba(255,255,255,.12)",borderRadius:9999,padding:"7px 13px"}}>{credits} TASKS LEFT</span>
          <button onClick={onNewProject} style={{...LAB,color:"rgba(255,255,255,.6)",border:"1px solid rgba(255,255,255,.12)",borderRadius:9999,padding:"7px 13px",background:"transparent",cursor:"pointer"}}>+ NEW</button>
          <span style={{width:28,height:28,borderRadius:"50%",background:"linear-gradient(135deg,#4c3c7a,#241a3d)",display:"flex",alignItems:"center",justifyContent:"center",fontFamily:DECK_DISP,fontWeight:500,fontSize:12}}>{(user?.name||"?").slice(0,1).toUpperCase()}</span>
        </div>

        {/* three columns */}
        <div style={{display:"grid",gridTemplateColumns:mobile?"1fr":"296px minmax(0,1fr) 368px",alignItems:"stretch"}}>

          {/* ── LEFT RAIL ── */}
          <div style={{borderRight:mobile?"none":"1px solid rgba(255,255,255,.07)",borderBottom:mobile?"1px solid rgba(255,255,255,.07)":"none",display:"flex",flexDirection:"column"}}>
            {/* presence */}
            <div style={{padding:"30px 24px 26px",borderBottom:"1px solid rgba(255,255,255,.07)",textAlign:"center",position:"relative",overflow:"hidden"}}>
              <div style={{position:"relative",width:132,height:132,margin:"0 auto 18px"}}>
                <div className="deck-anim" style={{position:"absolute",inset:0,borderRadius:"50%",background:"radial-gradient(circle,rgba(124,58,237,.45),rgba(124,58,237,0) 68%)",animation:"deckHalo 6s ease-in-out infinite"}}/>
                <div className="deck-anim" style={{position:"absolute",inset:26,borderRadius:"50%",background:"radial-gradient(circle at 34% 28%,#e9e4ff,#8b5cf6 42%,#4c1d95 78%,#2a0f5e)",boxShadow:"0 0 44px rgba(139,92,246,.55),inset 0 0 26px rgba(255,255,255,.22)",animation:"deckBreathe 5s ease-in-out infinite"}}/>
                <div style={{position:"absolute",inset:8,borderRadius:"50%",border:"1px solid rgba(167,139,250,.22)"}}/>
              </div>
              <div style={{fontFamily:DECK_DISP,fontWeight:500,fontSize:15,marginBottom:9}}>Aiveree is here</div>
              <div style={{...LAB,color:"#a99df0",lineHeight:1.5}}>{liveStreams.length>0?"TEAM WORKING":"READY WHEN YOU ARE"}</div>
              {d.momentum?.headline&&<div style={{fontSize:12.5,lineHeight:1.5,fontFamily:DECK_SANS,color:"rgba(255,255,255,.42)",marginTop:12}}>{d.momentum.headline}</div>}
            </div>
            {/* goal */}
            {goalText&&(
              <div style={{padding:24,borderBottom:"1px solid rgba(255,255,255,.07)"}}>
                <div style={{...LAB,marginBottom:16}}>The goal</div>
                <div style={{fontSize:17,lineHeight:1.4,fontFamily:DECK_SANS,marginBottom:20}}>{goalText}</div>
                <div style={{display:"flex",alignItems:"baseline",justifyContent:"space-between",marginBottom:8}}>
                  <span style={{fontFamily:DECK_DISP,fontWeight:600,fontSize:30,letterSpacing:"-0.03em"}}>{pct}%</span>
                  <span style={{...LAB,color:"#f0a03c"}}>{(d.momentum?.label||"IN PROGRESS").toUpperCase()}</span>
                </div>
                <div style={{height:5,borderRadius:3,background:"rgba(255,255,255,.09)",overflow:"hidden",marginBottom:14}}><div style={{width:`${pct}%`,height:"100%",borderRadius:3,background:"linear-gradient(90deg,#7c3aed,#c4b5fd)"}}/></div>
                <div style={{display:"flex",gap:18}}>
                  <div><div style={{fontFamily:DECK_DISP,fontWeight:500,fontSize:15}}>{doneStreams.length}</div><div style={{...LAB,marginTop:5,lineHeight:1.4}}>DELIVERED</div></div>
                  <div><div style={{fontFamily:DECK_DISP,fontWeight:500,fontSize:15}}>{liveStreams.length}</div><div style={{...LAB,marginTop:5,lineHeight:1.4}}>IN MOTION</div></div>
                  <div><div style={{fontFamily:DECK_DISP,fontWeight:500,fontSize:15}}>{credits}</div><div style={{...LAB,marginTop:5,lineHeight:1.4}}>TASKS LEFT</div></div>
                </div>
              </div>
            )}
            {/* also open */}
            <div style={{padding:24}}>
              <div style={{...LAB,marginBottom:14}}>Also open</div>
              {d.momentum?.focus&&(
                <div style={{background:"#151021",border:"1px solid rgba(255,255,255,.07)",borderRadius:10,padding:"13px 14px",marginBottom:12}}>
                  <div style={{fontSize:13.5,lineHeight:1.3,fontFamily:DECK_SANS}}>{d.momentum.focus}</div>
                  <div style={{...LAB,marginTop:6}}>CURRENT FOCUS</div>
                </div>
              )}
              <button onClick={onNewProject} style={{background:"none",border:"none",padding:0,fontSize:12.5,fontFamily:DECK_SANS,color:"#a99df0",cursor:"pointer"}}>+ Bring me something new</button>
            </div>
          </div>

          {/* ── CENTER ── */}
          <div style={{display:"flex",flexDirection:"column",borderRight:mobile?"none":"1px solid rgba(255,255,255,.07)",borderBottom:mobile?"1px solid rgba(255,255,255,.07)":"none",minWidth:0}}>
            {/* next move */}
            {d.next_best_action&&(
              <div style={{padding:mobile?"22px 18px":"26px 30px",borderBottom:"1px solid rgba(255,255,255,.07)",background:"linear-gradient(135deg,#1a1230 0%,#120d20 58%,#0f0b1a 100%)",position:"relative",overflow:"hidden"}}>
                <div style={{position:"absolute",top:-70,right:-40,width:280,height:280,background:"radial-gradient(circle,rgba(139,92,246,.22),transparent 66%)",pointerEvents:"none"}}/>
                <div style={{...LAB,color:"#c4b5fd",marginBottom:16}}>Your next move</div>
                <div style={{fontSize:mobile?20:26,lineHeight:1.32,fontFamily:DECK_SANS,maxWidth:"26em",marginBottom:10}}>{d.next_best_action.text}</div>
                {d.next_best_action.why&&<div style={{fontSize:13.5,lineHeight:1.5,fontFamily:DECK_SANS,color:"rgba(255,255,255,.5)",maxWidth:"44em",marginBottom:22}}>{d.next_best_action.why}</div>}
                <div style={{display:"flex",alignItems:"center",gap:12,flexWrap:"wrap"}}>
                  <button onClick={()=>sendChat(d.next_best_action.cta||"Let's do this")} style={{background:"#fff",color:"#16141c",border:"none",borderRadius:9999,padding:"13px 24px",fontSize:14.5,fontWeight:600,cursor:"pointer",fontFamily:DECK_SANS}}>{d.next_best_action.cta||"Let's do this"}</button>
                  {onAct&&<button onClick={()=>onAct(d.next_best_action.text)} style={{background:"transparent",border:"1px solid rgba(167,139,250,.5)",borderRadius:9999,padding:"13px 20px",fontSize:14.5,color:"#c4b5fd",cursor:"pointer",fontFamily:DECK_SANS}}>Have Aiveree do it →</button>}
                  <button onClick={()=>{setChatOpen(true);}} style={{background:"transparent",border:"1px solid rgba(255,255,255,.18)",borderRadius:9999,padding:"13px 20px",fontSize:14.5,color:"rgba(255,255,255,.82)",cursor:"pointer",fontFamily:DECK_SANS}}>Talk it through first</button>
                </div>
              </div>
            )}

            {/* her team, right now */}
            <div style={{padding:mobile?"22px 18px":"26px 30px",borderBottom:"1px solid rgba(255,255,255,.07)"}}>
              <div style={{display:"flex",alignItems:"baseline",gap:12,marginBottom:18,flexWrap:"wrap"}}>
                <span style={LAB}>Her team, right now</span>
                {liveStreams.length>0&&<span className="deck-anim" style={{...LAB,color:"#f0a03c",animation:"deckBlip 2.4s ease-in-out infinite"}}>● {liveStreams.length} IN MOTION</span>}
                <span style={{flex:1}}/>
                <span style={{fontSize:12,fontFamily:DECK_SANS,color:"rgba(255,255,255,.4)"}}>Each one produces a file you keep</span>
              </div>
              {liveStreams.length>0?(
                <div style={{display:"flex",flexDirection:"column",gap:12}}>
                  {liveStreams.map(({w,i})=>(
                    <div key={i} style={{background:"#141020",border:"1px solid rgba(240,160,60,.28)",borderRadius:12,padding:"16px 18px"}}>
                      <div style={{display:"flex",alignItems:"baseline",gap:12,marginBottom:8}}>
                        <span style={{fontFamily:DECK_DISP,fontWeight:500,fontSize:15,lineHeight:1.2}}>{w.title}</span>
                        <span style={{flex:1}}/>
                        <span style={{...LAB,color:"#f0a03c",whiteSpace:"nowrap"}}>IN PROGRESS</span>
                      </div>
                      <div style={{fontSize:13,lineHeight:1.5,fontFamily:DECK_SANS,color:"rgba(255,255,255,.55)",marginBottom:12}}>{w.detail}</div>
                      <div style={{height:4,borderRadius:2,background:"rgba(255,255,255,.08)",overflow:"hidden",position:"relative"}}>
                        <div style={{width:"58%",height:"100%",borderRadius:2,background:"#f0a03c"}}/>
                        <div className="deck-anim" style={{position:"absolute",top:0,left:0,width:"22%",height:"100%",background:"linear-gradient(90deg,transparent,rgba(255,255,255,.5),transparent)",animation:"deckSweep 2.8s linear infinite"}}/>
                      </div>
                      <div style={{...LAB,color:"rgba(255,255,255,.32)",marginTop:10}}>WILL PRODUCE → {safeFileName(w.title,"DELIVERABLE").toUpperCase().replace(/ /g,"-")}.MD</div>
                    </div>
                  ))}
                </div>
              ):(
                <div style={{fontSize:13.5,fontFamily:DECK_SANS,color:"rgba(255,255,255,.42)",padding:"4px 0"}}>All caught up — nothing in motion right now. Tell me what to work on next and I'll get my team on it.</div>
              )}
            </div>

            {/* delivered */}
            <div style={{padding:mobile?"22px 18px":"26px 30px",borderBottom:"1px solid rgba(255,255,255,.07)"}}>
              <div style={{display:"flex",alignItems:"baseline",gap:12,marginBottom:18}}>
                <span style={LAB}>Delivered · yours to keep</span>
                <span style={{flex:1}}/>
                {doneStreams.length>0&&<button onClick={downloadAll} style={{fontSize:12,fontFamily:DECK_SANS,color:"rgba(255,255,255,.5)",background:"none",border:"none",cursor:"pointer"}}>{doneStreams.length} file{doneStreams.length>1?"s":""} · download all</button>}
              </div>
              {doneStreams.length>0?(
                <div style={{border:"1px solid rgba(255,255,255,.07)",borderRadius:12,overflow:"hidden"}}>
                  {doneStreams.map(({w,i},row)=>(
                    <div key={i} style={{display:"grid",gridTemplateColumns:mobile?"1fr auto":"1fr 120px 96px",alignItems:"center",gap:12,padding:"14px 18px",background:row%2===0?"#141020":"#110e1c",borderBottom:row<doneStreams.length-1?"1px solid rgba(255,255,255,.06)":"none"}}>
                      <div style={{minWidth:0}}>
                        <div style={{fontFamily:DECK_DISP,fontWeight:500,fontSize:14.5,lineHeight:1.3}}>{w.title}</div>
                        <div style={{fontSize:12,lineHeight:1.4,fontFamily:DECK_SANS,color:"rgba(255,255,255,.45)",marginTop:4}}>{w.detail}</div>
                      </div>
                      {!mobile&&<span style={{...LAB,color:"#6ee7a8"}}>READY</span>}
                      <button onClick={()=>setViewingWs(i)} style={{border:"1px solid rgba(255,255,255,.16)",borderRadius:9999,padding:"7px 12px",fontSize:12,fontFamily:DECK_SANS,color:"#efedf5",textAlign:"center",background:"transparent",cursor:"pointer"}}>Open</button>
                    </div>
                  ))}
                </div>
              ):(
                <div style={{fontSize:13.5,fontFamily:DECK_SANS,color:"rgba(255,255,255,.42)"}}>Your team's first files will appear here as they finish — each one downloadable and yours to keep.</div>
              )}
            </div>

            {/* composer */}
            <div style={{marginTop:"auto",padding:mobile?"16px 18px":"18px 30px",borderTop:"1px solid rgba(255,255,255,.07)",background:"#0e0b17",position:mobile?"sticky":"static",bottom:0,zIndex:5}}>
              <div style={{display:"flex",alignItems:"center",gap:12,background:"#151021",border:"1px solid rgba(255,255,255,.1)",borderRadius:12,padding:"10px 12px"}}>
                <span className="deck-anim" style={{width:16,height:16,borderRadius:"50%",flexShrink:0,background:"radial-gradient(circle at 32% 28%,#ddd6fe,#7c3aed 62%,#3b1180)",animation:"deckBreathe 5s ease-in-out infinite"}}/>
                <input value={chatInp} onChange={e=>setChatInp(e.target.value)} onFocus={()=>setChatOpen(true)}
                  onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();sendChat();}}}
                  placeholder="Ask her anything, or tell her what changed…"
                  style={{flex:1,background:"transparent",border:"none",outline:"none",color:"#efedf5",fontSize:15,fontFamily:DECK_SANS,minWidth:0}}/>
                {voiceSupported&&!mobile&&<span style={{...LAB,color:"rgba(255,255,255,.28)"}}>TAP MIC TO SPEAK</span>}
                {voiceSupported&&<button onClick={()=>{setChatOpen(true);listening?stopListening():startListening();}} style={{width:34,height:34,borderRadius:8,background:listening?"#7c3aed":"#1c1630",border:"1px solid rgba(255,255,255,.12)",cursor:"pointer",fontSize:14,color:"#efedf5",flexShrink:0}}>🎤</button>}
                <button onClick={()=>sendChat()} style={{width:34,height:34,borderRadius:8,background:"#7c3aed",border:"none",display:"flex",alignItems:"center",justifyContent:"center",fontFamily:DECK_DISP,fontWeight:500,fontSize:15,color:"#fff",cursor:"pointer",flexShrink:0}}>→</button>
              </div>
              {caplist.length>0&&(
                <div style={{display:"flex",gap:8,marginTop:11,flexWrap:"wrap"}}>
                  {caplist.slice(0,4).map((cap,i)=>(
                    <button key={cap.id||i} onClick={()=>{if(credits<=0){setShowCreditGate(true);return;}setActiveCap(cap);}}
                      style={{border:"1px solid rgba(255,255,255,.1)",borderRadius:9999,padding:"6px 12px",fontSize:12,fontFamily:DECK_SANS,color:"rgba(255,255,255,.55)",background:"transparent",cursor:"pointer",display:"inline-flex",alignItems:"center",gap:6}}>
                      <span>{cap.icon||"⚙️"}</span>{cap.label||"Action"}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* ── RIGHT RAIL ── */}
          <div style={{display:"flex",flexDirection:"column"}}>
            {/* needs a quick decision */}
            {d.open_loops?.length>0&&(
              <div style={{padding:mobile?"22px 18px":"26px 24px",borderBottom:"1px solid rgba(255,255,255,.07)"}}>
                <div style={{...LAB,color:"#f0a03c",marginBottom:16}}>Needs a quick decision</div>
                <div style={{display:"flex",flexDirection:"column",gap:12}}>
                  {d.open_loops.map((l,i)=>(
                    <div key={i} style={{background:i===0?"#171126":"#141020",border:`1px solid ${i===0?"rgba(240,160,60,.3)":"rgba(255,255,255,.08)"}`,borderRadius:12,padding:16}}>
                      <div style={{fontSize:15,lineHeight:1.45,fontFamily:DECK_SANS,marginBottom:8}}>{l.title}</div>
                      <div style={{fontSize:12.5,lineHeight:1.5,fontFamily:DECK_SANS,color:"rgba(255,255,255,.45)",marginBottom:14}}>{l.detail}</div>
                      <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
                        <button onClick={()=>sendChat(`Help me decide: ${l.title}`)} style={{background:i===0?"#7c3aed":"transparent",border:i===0?"none":"1px solid rgba(255,255,255,.16)",borderRadius:9999,padding:"9px 16px",fontSize:13,fontWeight:i===0?600:400,fontFamily:DECK_SANS,color:i===0?"#fff":"rgba(255,255,255,.85)",cursor:"pointer"}}>Sort this with me →</button>
                        {onAct&&<button onClick={()=>onAct(`${l.title}. ${l.detail}`)} style={{background:"transparent",border:"1px solid rgba(167,139,250,.4)",borderRadius:9999,padding:"9px 14px",fontSize:13,fontFamily:DECK_SANS,color:"#c4b5fd",cursor:"pointer"}}>Have her do it</button>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {/* honest notes */}
            {d.quiet_progress?.length>0&&(
              <div style={{padding:mobile?"22px 18px":"26px 24px",borderBottom:"1px solid rgba(255,255,255,.07)"}}>
                <div style={{...LAB,marginBottom:6}}>Honest notes</div>
                <div style={{fontSize:11.5,lineHeight:1.5,fontFamily:DECK_SANS,color:"rgba(255,255,255,.32)",marginBottom:16}}>My thinking, not live data. I'll say so when it's a guess.</div>
                <div style={{display:"flex",flexDirection:"column",gap:16}}>
                  {d.quiet_progress.map((q,i)=>(
                    <div key={i} style={{paddingLeft:14,borderLeft:"2px solid rgba(167,139,250,.4)"}}>
                      <div style={{fontSize:14,lineHeight:1.5,fontFamily:DECK_SANS,color:"rgba(255,255,255,.78)"}}>{q.text}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {/* what Aiveree remembers */}
            <div style={{padding:mobile?"22px 18px":"26px 24px"}}>
              <div style={{...LAB,marginBottom:16}}>What Aiveree remembers</div>
              {memories===null?(
                <div style={{fontSize:13,fontFamily:DECK_SANS,color:"rgba(255,255,255,.35)"}}>Loading…</div>
              ):(
                <div style={{borderTop:"1px solid rgba(255,255,255,.07)"}}>
                  {memRows.map((m,i,arr)=>(
                    <div key={i} style={{padding:"13px 0",borderBottom:i<arr.length-1?"1px solid rgba(255,255,255,.07)":"none"}}>
                      <div style={{fontSize:13.5,lineHeight:1.45,fontFamily:DECK_SANS,color:"rgba(255,255,255,.78)"}}>{m.text}</div>
                      <div style={{...LAB,color:"rgba(255,255,255,.3)",marginTop:7}}>{m.tag}</div>
                    </div>
                  ))}
                </div>
              )}
              <div style={{fontSize:12.5,fontFamily:DECK_SANS,color:"#a99df0",marginTop:16}}>Edit or forget any of this from the Memory tab →</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── ACT CONSOLE (computer-use execution) ─────────────────────────────────────
// Hand Aiveree a real-world task. She drives a real browser on the server, shows
// you the live screen, hands logins back to you, and asks before anything
// irreversible. Backed by the agent-dispatch / agent-status / agent-resume
// functions and the execution service.
const ACT_EXAMPLES=[
  "Find the cheapest UK supplier for eco-friendly kraft mailing boxes and get a quote page ready",
  "Research three competitors' pricing pages and put the numbers side by side",
  "Fill in my details on this form and get it ready to send (I'll approve before it goes)",
];

function AgentConsole({user,credits,onCreditUsed,mobile,prefill,onPrefillUsed}){
  const[task,setTask]=useState(prefill||"");
  // When the deck routes a task here, drop it into the box (don't auto-run).
  useEffect(()=>{if(prefill){setTask(prefill);onPrefillUsed&&onPrefillUsed();}},[prefill]);// eslint-disable-line
  const[startUrl,setStartUrl]=useState("");
  const[runId,setRunId]=useState(null);
  const[run,setRun]=useState(null);
  const[steps,setSteps]=useState([]);
  const[busy,setBusy]=useState(false);
  const[err,setErr]=useState("");
  const[note,setNote]=useState("");
  const[showGate,setShowGate]=useState(false);
  const[notConfigured,setNotConfigured]=useState(false);
  const[recent,setRecent]=useState([]);
  const pollRef=useRef(null);

  // Load recent runs for the "pick up where you left off" list.
  useEffect(()=>{
    if(runId)return;
    apiFetch("/.netlify/functions/agent-list",{}).then(r=>r.ok?r.json():{runs:[]}).then(d=>setRecent(d.runs||[])).catch(()=>{});
  },[runId]);

  const status=run?.status;
  const activeStatus=["running","needs_login","needs_approval"].includes(status);

  // Poll for live state while a run is active.
  useEffect(()=>{
    if(!runId)return;
    let stop=false;
    const tick=async()=>{
      try{
        const res=await apiFetch("/.netlify/functions/agent-status",{run_id:runId});
        if(res.ok){const d=await res.json();if(!stop){setRun(d.run);setSteps(d.steps||[]);}}
      }catch{}
    };
    tick();
    pollRef.current=setInterval(tick,2500);
    return()=>{stop=true;clearInterval(pollRef.current);};
  },[runId]);

  // Stop polling once the run is finished.
  useEffect(()=>{
    if(run&&!activeStatus&&pollRef.current){clearInterval(pollRef.current);pollRef.current=null;}
  },[status]);// eslint-disable-line

  const dispatch=async()=>{
    const t=task.trim();
    if(!t||busy)return;
    if(credits<=0){setShowGate(true);return;}
    setBusy(true);setErr("");setNotConfigured(false);
    try{
      const res=await apiFetch("/.netlify/functions/agent-dispatch",{task:t,start_url:startUrl.trim()||undefined});
      if(res.status===503){setNotConfigured(true);setBusy(false);return;}
      if(res.status===402){setShowGate(true);saveCredits(0);onCreditUsed(0);setBusy(false);return;}
      const d=await res.json();
      if(!res.ok){setErr(d.detail||d.error||"Could not start the task.");setBusy(false);return;}
      if(typeof d.credits_remaining==="number"){saveCredits(d.credits_remaining);onCreditUsed(d.credits_remaining);}
      setRunId(d.run_id);setRun({status:"running",task:t});setSteps([]);
    }catch{setErr("Something went wrong starting the task.");}
    setBusy(false);
  };

  const resume=async(n)=>{
    setBusy(true);
    try{
      await apiFetch("/.netlify/functions/agent-resume",{run_id:runId,note:n});
      setNote("");
      // optimistic: flip to running so the UI doesn't sit on the checkpoint
      setRun(r=>({...r,status:"running",checkpoint_kind:null}));
    }catch{}
    setBusy(false);
  };

  const cancel=async()=>{
    try{await apiFetch("/.netlify/functions/agent-cancel",{run_id:runId});}catch{}
    setRun(r=>r?{...r,status:"stopped",result:"Stopped by you."}:r);
  };
  const reset=()=>{setRunId(null);setRun(null);setSteps([]);setTask("");setStartUrl("");setErr("");};

  const card={background:"#fff",border:"1px solid #e8e8e8",borderRadius:14};
  const badge=(s)=>{
    const map={running:["#d97706","Working"],needs_login:["#5b21b6","Waiting for you to sign in"],needs_approval:["#5b21b6","Needs your approval"],complete:["#16a34a","Done"],stopped:["#999","Stopped"],error:["#c1440e","Hit a problem"]};
    const[c,l]=map[s]||["#999",s||""];
    return <span style={{fontSize:11,color:c,background:`${c}14`,padding:"3px 10px",borderRadius:20,fontFamily:"Inter,sans-serif",fontWeight:500}}>{l}</span>;
  };

  // ── Empty state ──
  if(!runId){
    return(
      <div style={{minHeight:"100vh",background:"#fdfdfd"}}>
        {showGate&&<CreditGate onClose={()=>setShowGate(false)}/>}
        <div style={{maxWidth:720,margin:"0 auto",padding:mobile?"30px 16px 80px":"52px 28px 80px"}}>
          <div style={{textAlign:"center",marginBottom:24}}>
            <div style={{width:52,height:52,borderRadius:14,background:"linear-gradient(135deg,#5b21b6,#a78bfa)",display:"inline-flex",alignItems:"center",justifyContent:"center",fontSize:24,marginBottom:16}}>🙌</div>
            <h1 style={{fontFamily:"Inter,sans-serif",fontWeight:300,fontSize:mobile?24:32,letterSpacing:-0.5,color:"#000",marginBottom:8}}>Let Aiveree do it</h1>
            <p style={{fontSize:14,color:"#888",fontWeight:300,fontFamily:"Inter,sans-serif",lineHeight:1.6,maxWidth:480,margin:"0 auto"}}>Give her a real task on the web. She works on a real browser, shows you the screen as she goes, hands logins back to you, and always asks before anything that can't be undone.</p>
          </div>

          {notConfigured&&(
            <div style={{background:"#fffbeb",border:"1px solid #fde68a",borderRadius:12,padding:"14px 16px",marginBottom:16}}>
              <div style={{fontSize:13,color:"#92400e",fontFamily:"Inter,sans-serif",fontWeight:500,marginBottom:3}}>Execution service not connected yet</div>
              <div style={{fontSize:12,color:"#a16207",fontFamily:"Inter,sans-serif",lineHeight:1.6}}>The engine is built and ready. It needs the host + cloud browser connected (see GO-LIVE in agent-runtime). Everything else works once those keys are set.</div>
            </div>
          )}

          <div style={{...card,padding:mobile?16:20,marginBottom:16}}>
            <textarea value={task} onChange={e=>setTask(e.target.value)}
              placeholder="e.g. Find the cheapest next-day 4kg dumbbell on a UK retailer and get it to the basket (I'll approve checkout)"
              rows={4}
              style={{width:"100%",background:"#fafafa",border:"1px solid #e8e8e8",borderRadius:10,padding:"13px 15px",fontSize:14,color:"#000",outline:"none",fontFamily:"Inter,sans-serif",fontWeight:300,resize:"vertical",lineHeight:1.6,boxSizing:"border-box"}}/>
            <input value={startUrl} onChange={e=>setStartUrl(e.target.value)} placeholder="Start at a specific website? (optional, e.g. https://amazon.co.uk)"
              style={{width:"100%",marginTop:8,background:"#fafafa",border:"1px solid #e8e8e8",borderRadius:10,padding:"10px 14px",fontSize:13,color:"#000",outline:"none",fontFamily:"Inter,sans-serif",fontWeight:300,boxSizing:"border-box"}}/>
            {err&&<p style={{fontSize:12,color:"#c1440e",marginTop:8,fontFamily:"Inter,sans-serif"}}>{err}</p>}
            <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginTop:12,gap:10,flexWrap:"wrap"}}>
              <span style={{fontSize:11,color:"#bbb",fontFamily:"Inter,sans-serif"}}>{credits} tasks left · uses 1 task</span>
              <button onClick={dispatch} disabled={busy||!task.trim()} style={{background:"#000",border:"none",borderRadius:9999,padding:"11px 22px",fontSize:14,color:"#fff",fontWeight:500,cursor:busy||!task.trim()?"not-allowed":"pointer",opacity:busy||!task.trim()?0.4:1,fontFamily:"Inter,sans-serif"}}>{busy?"Starting…":"Do it →"}</button>
            </div>
          </div>

          <div style={{display:"flex",flexDirection:"column",gap:7}}>
            <div style={{fontSize:11,color:"#bbb",fontFamily:"Inter,sans-serif",marginBottom:2}}>Try one of these</div>
            {ACT_EXAMPLES.map((ex,i)=>(
              <button key={i} onClick={()=>setTask(ex)} style={{textAlign:"left",background:"#fff",border:"1px solid #eee",borderRadius:10,padding:"11px 14px",fontSize:13,color:"#555",cursor:"pointer",fontFamily:"Inter,sans-serif",fontWeight:300}}>{ex}</button>
            ))}
          </div>

          {recent.length>0&&(
            <div style={{marginTop:22}}>
              <div style={{fontSize:11,color:"#bbb",fontFamily:"Inter,sans-serif",marginBottom:7}}>Recent tasks</div>
              <div style={{display:"flex",flexDirection:"column",gap:6}}>
                {recent.map(r=>{
                  const[c,l]=({running:["#d97706","Working"],needs_login:["#5b21b6","Waiting on you"],needs_approval:["#5b21b6","Needs approval"],complete:["#16a34a","Done"],stopped:["#999","Stopped"],error:["#c1440e","Problem"]})[r.status]||["#999",r.status||""];
                  return(
                    <button key={r.id} onClick={()=>{setRunId(r.id);setRun({status:r.status,task:r.task});}} style={{textAlign:"left",background:"#fff",border:"1px solid #eee",borderRadius:10,padding:"10px 13px",cursor:"pointer",fontFamily:"Inter,sans-serif",display:"flex",alignItems:"center",gap:10}}>
                      <span style={{flex:1,minWidth:0,fontSize:13,color:"#444",fontWeight:300,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{r.task}</span>
                      <span style={{fontSize:10,color:c,background:`${c}14`,padding:"3px 9px",borderRadius:20,fontWeight:500,flexShrink:0}}>{l}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <p style={{fontSize:11,color:"#c9c9c9",marginTop:18,fontFamily:"Inter,sans-serif",lineHeight:1.6,textAlign:"center"}}>Aiveree never types your passwords — she hands sign-in back to you. She won't send, buy, or submit anything without your yes.</p>
        </div>
      </div>
    );
  }

  // ── Live run ──
  return(
    <div style={{minHeight:"100vh",background:"#fdfdfd"}}>
      {showGate&&<CreditGate onClose={()=>setShowGate(false)}/>}
      <div style={{maxWidth:980,margin:"0 auto",padding:mobile?"16px 12px 80px":"22px 24px 48px"}}>
        <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:14,flexWrap:"wrap"}}>
          <div style={{flex:1,minWidth:0}}>
            <div style={{fontFamily:"Inter,sans-serif",fontSize:14,fontWeight:500,color:"#000",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{run?.task||"Task"}</div>
            <div style={{fontSize:11,color:"#bbb",fontFamily:"Inter,sans-serif"}}>Aiveree is working on a real browser</div>
          </div>
          {badge(status)}
          {activeStatus&&<button onClick={cancel} style={{background:"#fff",border:"1px solid #fecaca",borderRadius:9999,padding:"7px 14px",fontSize:12,color:"#c1440e",cursor:"pointer",fontFamily:"Inter,sans-serif"}}>Stop</button>}
          {!activeStatus&&<button onClick={reset} style={{background:"#f5f5f5",border:"1px solid #e5e5e5",borderRadius:9999,padding:"7px 14px",fontSize:12,color:"#555",cursor:"pointer",fontFamily:"Inter,sans-serif"}}>New task</button>}
        </div>

        <div style={{display:"grid",gridTemplateColumns:mobile?"1fr":"1fr 300px",gap:14,alignItems:"start"}}>
          {/* live screen */}
          <div style={{...card,overflow:"hidden",position:"relative",minHeight:mobile?300:460}}>
            {run?.latest_shot
              ? <img alt="live screen" src={`data:image/png;base64,${run.latest_shot}`} style={{width:"100%",display:"block"}}/>
              : <div style={{padding:"60px 20px",textAlign:"center",color:"#bbb",fontFamily:"Inter,sans-serif",fontSize:13}}>Opening the browser…</div>}
            {status==="running"&&(
              <div style={{position:"absolute",top:10,left:10,background:"rgba(0,0,0,0.7)",color:"#fff",borderRadius:20,padding:"4px 11px",fontSize:11,fontFamily:"Inter,sans-serif",display:"flex",alignItems:"center",gap:6}}>
                <span style={{width:6,height:6,borderRadius:3,background:"#f0a03c",animation:"pulse 1.2s ease infinite"}}/>working
              </div>
            )}
          </div>

          {/* side: thought, checkpoint, action log */}
          <div style={{display:"flex",flexDirection:"column",gap:12}}>
            {run?.thought&&<div style={{...card,padding:"12px 14px",fontSize:12.5,color:"#555",fontFamily:"Inter,sans-serif",lineHeight:1.6,fontWeight:300}}>💭 {run.thought}</div>}

            {status==="needs_login"&&(
              <div style={{background:"#f5f3ff",border:"1px solid #ddd6fe",borderRadius:12,padding:14}}>
                <div style={{fontSize:13,fontWeight:500,color:"#5b21b6",fontFamily:"Inter,sans-serif",marginBottom:6}}>Sign-in needed</div>
                <p style={{fontSize:12,color:"#6d28d9",fontFamily:"Inter,sans-serif",lineHeight:1.6,marginBottom:10}}>{run.checkpoint_summary||"A login screen came up."} Aiveree won't type your password. {run.live_url?"Open the live browser, sign in, then tap continue.":"Sign in, then tap continue."}</p>
                {run.live_url&&<a href={run.live_url} target="_blank" rel="noreferrer" style={{display:"inline-block",marginBottom:10,fontSize:12,color:"#5b21b6",fontFamily:"Inter,sans-serif",fontWeight:500}}>Open the live browser →</a>}
                <button onClick={()=>resume("I have logged in, please continue")} disabled={busy} style={{width:"100%",background:"#5b21b6",border:"none",borderRadius:9,padding:"10px",fontSize:13,color:"#fff",fontWeight:500,cursor:"pointer",fontFamily:"Inter,sans-serif",opacity:busy?0.5:1}}>I've signed in, continue</button>
              </div>
            )}

            {status==="needs_approval"&&(
              <div style={{background:"#fffbeb",border:"1px solid #fde68a",borderRadius:12,padding:14}}>
                <div style={{fontSize:13,fontWeight:500,color:"#92400e",fontFamily:"Inter,sans-serif",marginBottom:6}}>Approve before she does this</div>
                <p style={{fontSize:13,color:"#78350f",fontFamily:"Inter,sans-serif",lineHeight:1.6,marginBottom:4}}>{run.checkpoint_summary}</p>
                {run.checkpoint_details&&<p style={{fontSize:11.5,color:"#a16207",fontFamily:"Inter,sans-serif",lineHeight:1.6,marginBottom:10}}>{run.checkpoint_details}</p>}
                <div style={{display:"flex",gap:8,marginBottom:8}}>
                  <button onClick={()=>resume("Approved, go ahead")} disabled={busy} style={{flex:1,background:"#16a34a",border:"none",borderRadius:9,padding:"10px",fontSize:13,color:"#fff",fontWeight:500,cursor:"pointer",fontFamily:"Inter,sans-serif",opacity:busy?0.5:1}}>Approve</button>
                </div>
                <input value={note} onChange={e=>setNote(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&note.trim())resume(note);}} placeholder="…or tell her what to change" style={{width:"100%",background:"#fff",border:"1px solid #fde68a",borderRadius:8,padding:"8px 11px",fontSize:12,color:"#000",outline:"none",fontFamily:"Inter,sans-serif",boxSizing:"border-box"}}/>
              </div>
            )}

            {status==="complete"&&(
              <div style={{background:"#f0fdf4",border:"1px solid #bbf7d0",borderRadius:12,padding:14}}>
                <div style={{fontSize:13,fontWeight:500,color:"#16a34a",fontFamily:"Inter,sans-serif",marginBottom:6}}>Done ✓</div>
                <p style={{fontSize:13,color:"#166534",fontFamily:"Inter,sans-serif",lineHeight:1.7}}>{run.result||"Task complete."}</p>
              </div>
            )}
            {(status==="error"||status==="stopped")&&(
              <div style={{background:"#fef2f2",border:"1px solid #fecaca",borderRadius:12,padding:14}}>
                <div style={{fontSize:13,fontWeight:500,color:"#c1440e",fontFamily:"Inter,sans-serif",marginBottom:6}}>{status==="error"?"Hit a problem":"Stopped"}</div>
                <p style={{fontSize:12.5,color:"#991b1b",fontFamily:"Inter,sans-serif",lineHeight:1.6}}>{run.result||"The run didn't finish. You can try again."}</p>
              </div>
            )}

            {steps.length>0&&(
              <div style={{...card,padding:"10px 12px"}}>
                <div style={{fontSize:10.5,color:"#bbb",fontFamily:"Inter,sans-serif",textTransform:"uppercase",letterSpacing:1,marginBottom:7}}>What she's done</div>
                <div style={{display:"flex",flexDirection:"column",gap:5,maxHeight:220,overflow:"auto"}}>
                  {steps.slice(-20).map((s,i)=>(
                    <div key={i} style={{fontSize:11.5,color:"#666",fontFamily:"Inter,sans-serif",lineHeight:1.5}}>
                      <span style={{color:"#a78bfa"}}>→</span> {s.action}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── BUILD STUDIO ─────────────────────────────────────────────────────────────
// Phase 1: describe → Claude generates ONE self-contained HTML page → live
// sandboxed preview → iterate in plain English → download. Publishing to a
// shareable URL comes in Phase 2 (served from a separate origin for safety).
const BUILD_SYSTEM=`You are Aiveree's builder. You turn a plain-English request into ONE complete, self-contained web page.

Rules:
- Output a SINGLE valid HTML document starting with <!doctype html> and ending with </html>.
- Put ALL CSS in a <style> tag and ALL JavaScript in a <script> tag in the same file. No external files, no build step, no imports that need bundling.
- You MAY load libraries or fonts from a CDN via <script src> or <link href> (e.g. cdnjs, Google Fonts) when they genuinely help.
- Make it responsive and genuinely well designed on both phone and desktop. Real, usable design, not a placeholder.
- Use real, sensible content relevant to the request. Never "lorem ipsum" filler.
- If the page needs interactivity (a form, a calculator, tabs), make it actually work in the browser with vanilla JavaScript.
- Do not include explanations, notes to the user, or markdown fences. Return ONLY the HTML document itself.`;

function extractHTML(t){
  if(!t)return"";
  let s=String(t).trim();
  const fence=s.match(/```(?:html)?\s*([\s\S]*?)```/i);
  if(fence)s=fence[1].trim();
  const lo=s.search(/<!doctype html>|<html[\s>]/i);
  if(lo>0)s=s.slice(lo);
  return s.trim();
}

function BuildStudio({user,credits,onCreditUsed,mobile}){
  const[prompt,setPrompt]=useState("");
  const[html,setHtml]=useState("");
  const[title,setTitle]=useState("");
  const[busy,setBusy]=useState(false);
  const[err,setErr]=useState("");
  const[iterInp,setIterInp]=useState("");
  const[showCode,setShowCode]=useState(false);
  const[showGate,setShowGate]=useState(false);
  const[showPublish,setShowPublish]=useState(false);
  const[frameKey,setFrameKey]=useState(0);
  const previewRef=useRef(null);

  const EXAMPLES=[
    "A landing page for my candle business with an email sign-up",
    "A one-page booking form for a mobile dog groomer",
    "A simple portfolio site for a freelance photographer",
    "A pricing page with three tiers and a monthly/yearly toggle",
  ];

  const run=async(userText,isIterate)=>{
    const text=(userText||"").trim();
    if(!text||busy)return;
    if(credits<=0){setShowGate(true);return;}
    setBusy(true);setErr("");
    try{
      const messages=isIterate
        ? [{role:"user",content:`Here is the current page:\n\n${html}\n\nMake this change: ${text}\n\nReturn the FULL updated HTML document.`}]
        : [{role:"user",content:`Build this: ${text}`}];
      const res=await apiFetch("/.netlify/functions/claude",{messages,system:BUILD_SYSTEM});
      if(res.status===402){setShowGate(true);saveCredits(0);onCreditUsed(0);setBusy(false);return;}
      const data=await res.json();
      if(typeof data.credits_remaining==="number"){saveCredits(data.credits_remaining);onCreditUsed(data.credits_remaining);}
      const raw=data.content?data.content.filter(b=>b.type==="text").map(b=>b.text).join(""):"";
      const doc=extractHTML(raw);
      if(!doc||!/<html|<!doctype/i.test(doc)){setErr(data.detail||data.error||"That didn't come back as a page. Try describing it a little differently.");setBusy(false);return;}
      setHtml(doc);setFrameKey(k=>k+1);
      if(!isIterate){setTitle(text.slice(0,60));setIterInp("");}
      else setIterInp("");
    }catch{setErr("Something went wrong. Please try again.");}
    setBusy(false);
  };

  const downloadHTML=()=>{
    try{
      const blob=new Blob([html],{type:"text/html"});
      const url=URL.createObjectURL(blob);
      const a=document.createElement("a");
      a.href=url;a.download=`${safeFileName(title,"aiveree-site")}.html`;
      document.body.appendChild(a);a.click();
      setTimeout(()=>{URL.revokeObjectURL(url);a.remove();},0);
    }catch{}
  };

  const card={background:"#fff",border:"1px solid #e8e8e8",borderRadius:14};

  // ── Empty state: describe what to build ──
  if(!html){
    return(
      <div style={{minHeight:"100vh",background:"#fdfdfd"}}>
        {showGate&&<CreditGate onClose={()=>setShowGate(false)}/>}
        <div style={{maxWidth:760,margin:"0 auto",padding:mobile?"30px 16px 80px":"56px 28px 80px"}}>
          <div style={{textAlign:"center",marginBottom:26}}>
            <div style={{width:52,height:52,borderRadius:14,background:"linear-gradient(135deg,#5b21b6,#a78bfa)",display:"inline-flex",alignItems:"center",justifyContent:"center",fontSize:24,marginBottom:16}}>🛠️</div>
            <h1 style={{fontFamily:"Inter,sans-serif",fontWeight:300,fontSize:mobile?24:32,letterSpacing:-0.5,color:"#000",marginBottom:8}}>Build something real</h1>
            <p style={{fontSize:14,color:"#888",fontWeight:300,fontFamily:"Inter,sans-serif",lineHeight:1.6,maxWidth:460,margin:"0 auto"}}>Describe a site or page in plain English. Aiveree builds it, you see it live, and you shape it by just asking.</p>
          </div>
          <div style={{...card,padding:mobile?16:20,marginBottom:16}}>
            <textarea value={prompt} onChange={e=>setPrompt(e.target.value)}
              onKeyDown={e=>{if(e.key==="Enter"&&(e.metaKey||e.ctrlKey)){e.preventDefault();run(prompt,false);}}}
              placeholder="e.g. A landing page for my candle business with an email sign-up form and a warm, cosy feel"
              rows={4}
              style={{width:"100%",background:"#fafafa",border:"1px solid #e8e8e8",borderRadius:10,padding:"13px 15px",fontSize:14,color:"#000",outline:"none",fontFamily:"Inter,sans-serif",fontWeight:300,resize:"vertical",lineHeight:1.6,boxSizing:"border-box"}}/>
            {err&&<p style={{fontSize:12,color:"#c1440e",marginTop:8,fontFamily:"Inter,sans-serif"}}>{err}</p>}
            <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginTop:12,gap:10,flexWrap:"wrap"}}>
              <span style={{fontSize:11,color:"#bbb",fontFamily:"Inter,sans-serif"}}>{credits} tasks left · uses 1 task</span>
              <button onClick={()=>run(prompt,false)} disabled={busy||!prompt.trim()}
                style={{background:"#000",border:"none",borderRadius:9999,padding:"11px 22px",fontSize:14,color:"#fff",fontWeight:500,cursor:busy||!prompt.trim()?"not-allowed":"pointer",opacity:busy||!prompt.trim()?0.4:1,fontFamily:"Inter,sans-serif"}}>{busy?"Building…":"Build it →"}</button>
            </div>
          </div>
          <div style={{display:"flex",flexDirection:"column",gap:7}}>
            <div style={{fontSize:11,color:"#bbb",fontFamily:"Inter,sans-serif",marginBottom:2}}>Or start from an idea</div>
            {EXAMPLES.map((ex,i)=>(
              <button key={i} onClick={()=>{setPrompt(ex);}} style={{textAlign:"left",background:"#fff",border:"1px solid #eee",borderRadius:10,padding:"11px 14px",fontSize:13,color:"#555",cursor:"pointer",fontFamily:"Inter,sans-serif",fontWeight:300}}>{ex}</button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // ── Builder: preview + iterate ──
  return(
    <div style={{minHeight:"100vh",background:"#fdfdfd"}}>
      {showGate&&<CreditGate onClose={()=>setShowGate(false)}/>}
      {showPublish&&(
        <div onClick={()=>setShowPublish(false)} style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.4)",zIndex:2000,display:"flex",alignItems:"center",justifyContent:"center",padding:20,backdropFilter:"blur(6px)"}}>
          <div onClick={e=>e.stopPropagation()} style={{...card,padding:26,maxWidth:400,textAlign:"center"}}>
            <div style={{fontSize:30,marginBottom:10}}>🌐</div>
            <h3 style={{fontFamily:"Inter,sans-serif",fontWeight:400,fontSize:19,color:"#000",marginBottom:8}}>Publishing is coming next</h3>
            <p style={{fontSize:13,color:"#777",lineHeight:1.7,fontWeight:300,fontFamily:"Inter,sans-serif",marginBottom:18}}>Very soon you'll publish this to a shareable Aiveree link in one click. For now you can download it and put it anywhere. We're setting up safe hosting on a separate address first.</p>
            <button onClick={()=>{setShowPublish(false);downloadHTML();}} style={{background:"#000",border:"none",borderRadius:9999,padding:"11px 20px",fontSize:13,color:"#fff",fontWeight:500,cursor:"pointer",fontFamily:"Inter,sans-serif",marginBottom:8,width:"100%"}}>Download the file instead</button>
            <button onClick={()=>setShowPublish(false)} style={{background:"none",border:"none",color:"#bbb",cursor:"pointer",fontSize:12,fontFamily:"Inter,sans-serif"}}>Close</button>
          </div>
        </div>
      )}
      <div style={{maxWidth:1280,margin:"0 auto",padding:mobile?"14px 12px 80px":"18px 24px 40px"}}>
        {/* toolbar */}
        <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:14,flexWrap:"wrap"}}>
          <div style={{flex:1,minWidth:0}}>
            <div style={{fontFamily:"Inter,sans-serif",fontSize:13,fontWeight:500,color:"#000",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{title||"Your build"}</div>
            <div style={{fontSize:11,color:"#bbb",fontFamily:"Inter,sans-serif"}}>Live preview · runs in a safe sandbox</div>
          </div>
          <button onClick={()=>setShowCode(c=>!c)} style={{background:showCode?"#f0edfb":"#f5f5f5",border:`1px solid ${showCode?"#d9cffb":"#e5e5e5"}`,borderRadius:9999,padding:"7px 14px",fontSize:12,color:showCode?"#5b21b6":"#555",cursor:"pointer",fontFamily:"Inter,sans-serif"}}>{showCode?"Preview":"Code"}</button>
          <button onClick={downloadHTML} style={{background:"#f5f5f5",border:"1px solid #e5e5e5",borderRadius:9999,padding:"7px 14px",fontSize:12,color:"#555",cursor:"pointer",fontFamily:"Inter,sans-serif"}}>Download</button>
          <button onClick={()=>setShowPublish(true)} style={{background:"#000",border:"none",borderRadius:9999,padding:"7px 16px",fontSize:12,color:"#fff",fontWeight:500,cursor:"pointer",fontFamily:"Inter,sans-serif"}}>Publish</button>
        </div>

        <div style={{display:"grid",gridTemplateColumns:mobile?"1fr":"340px 1fr",gap:14,alignItems:"start"}}>
          {/* iterate panel */}
          <div style={{...card,padding:16,position:mobile?"relative":"sticky",top:70}}>
            <div style={{fontFamily:"Inter,sans-serif",fontWeight:500,fontSize:12,color:"#000",marginBottom:4}}>Shape it</div>
            <p style={{fontSize:11,color:"#bbb",fontFamily:"Inter,sans-serif",fontWeight:300,marginBottom:12,lineHeight:1.5}}>Tell Aiveree what to change and she'll rebuild the page.</p>
            <textarea value={iterInp} onChange={e=>setIterInp(e.target.value)}
              onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();run(iterInp,true);}}}
              placeholder="e.g. Make the header dark green and add a photo gallery"
              rows={3}
              style={{width:"100%",background:"#fafafa",border:"1px solid #e8e8e8",borderRadius:9,padding:"10px 12px",fontSize:13,color:"#000",outline:"none",fontFamily:"Inter,sans-serif",fontWeight:300,resize:"vertical",lineHeight:1.5,boxSizing:"border-box"}}/>
            {err&&<p style={{fontSize:11,color:"#c1440e",marginTop:7,fontFamily:"Inter,sans-serif"}}>{err}</p>}
            <button onClick={()=>run(iterInp,true)} disabled={busy||!iterInp.trim()}
              style={{width:"100%",marginTop:10,background:"#000",border:"none",borderRadius:9,padding:"10px",fontSize:13,color:"#fff",fontWeight:500,cursor:busy||!iterInp.trim()?"not-allowed":"pointer",opacity:busy||!iterInp.trim()?0.4:1,fontFamily:"Inter,sans-serif"}}>{busy?"Rebuilding…":"Update the page"}</button>
            <div style={{fontSize:10,color:"#ccc",marginTop:8,fontFamily:"Inter,sans-serif",textAlign:"center"}}>{credits} tasks left · each change uses 1</div>
          </div>

          {/* preview / code */}
          <div style={{...card,overflow:"hidden",minHeight:mobile?420:600,position:"relative"}}>
            {busy&&<div style={{position:"absolute",inset:0,background:"rgba(255,255,255,0.6)",zIndex:5,display:"flex",alignItems:"center",justifyContent:"center",backdropFilter:"blur(2px)"}}><div style={{display:"flex",gap:5}}>{[0,1,2].map(i=><div key={i} style={{width:8,height:8,borderRadius:4,background:"#5b21b6",animation:`pulse 1.2s ease ${i*.2}s infinite`}}/>)}</div></div>}
            {showCode?(
              <pre style={{margin:0,padding:16,fontSize:11.5,lineHeight:1.6,color:"#333",fontFamily:"ui-monospace,Menlo,monospace",whiteSpace:"pre-wrap",wordBreak:"break-word",maxHeight:mobile?420:600,overflow:"auto"}}>{html}</pre>
            ):(
              <iframe key={frameKey} ref={previewRef} title="preview" srcDoc={html}
                sandbox="allow-scripts allow-forms allow-popups allow-modals"
                style={{width:"100%",height:mobile?420:600,border:"none",display:"block",background:"#fff"}}/>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── PROJECTS ─────────────────────────────────────────────────────────────────
// ─── MEMORY CENTRE ────────────────────────────────────────────────────────────
// The real, wired "what Aiveree remembers" surface: view/edit/forget memories,
// a chronological timeline, and first-class projects. Everything here hits the
// live memory/projects functions — no illustrative placeholders.
function MemoryCentre({mobile}){
  const [tab,setTab]=useState("memory");
  const [mem,setMem]=useState(null);
  const [tl,setTl]=useState(null);
  const [projects,setProjects]=useState(null);
  const [editing,setEditing]=useState(null);
  const [draft,setDraft]=useState("");
  const [np,setNp]=useState({name:"",description:""});
  const [busy,setBusy]=useState(false);

  useEffect(()=>{
    if(tab==="memory"&&mem===null) listMemories().then(setMem);
    if(tab==="timeline"&&tl===null) memoryTimeline().then(setTl);
    if(tab==="projects"&&projects===null) listProjects().then(setProjects);
  },[tab]);// eslint-disable-line

  const fmtDate=(s)=>{try{return new Date(s).toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric"});}catch{return"";}};
  const monthLabel=(k)=>{const[y,m]=(k||"").split("-");return new Date(Number(y),Number(m)-1,1).toLocaleDateString("en-GB",{month:"long",year:"numeric"});};

  const saveEdit=async(m)=>{const v=draft.trim();if(!v){setEditing(null);return;}setBusy(true);const upd=await editMemory(m.id,{content:v});if(upd)setMem(mem.map(x=>x.id===m.id?{...x,...upd}:x));setEditing(null);setBusy(false);};
  const forget=async(m)=>{if(!window.confirm("Forget this memory? Aiveree will no longer use it."))return;setBusy(true);const ok=await forgetMemory(m.id);if(ok)setMem(mem.filter(x=>x.id!==m.id));setBusy(false);};
  const addProject=async()=>{const n=np.name.trim();if(!n||busy)return;setBusy(true);const p=await createProjectRecord(n,np.description);if(p)setProjects([p,...(projects||[])]);setNp({name:"",description:""});setBusy(false);};
  const setStatus=async(p,status)=>{const upd=await updateProjectRecord(p.id,{status});if(upd)setProjects(projects.map(x=>x.id===p.id?upd:x));};
  const delProject=async(p)=>{if(!window.confirm(`Delete "${p.name}"? This can't be undone.`))return;const ok=await deleteProjectRecord(p.id);if(ok)setProjects(projects.filter(x=>x.id!==p.id));};

  const TABS=[["memory","Memory"],["timeline","Timeline"],["projects","Projects"]];
  const card={background:"#fff",border:"1px solid #e8e8e8",borderRadius:12,padding:mobile?14:"16px 18px"};
  const btn={background:"#000",border:"none",borderRadius:9999,padding:"8px 16px",fontSize:12,color:"#fff",fontWeight:500,cursor:"pointer",fontFamily:"Inter,sans-serif"};
  const ghost={background:"#f5f5f5",border:"1px solid #e5e5e5",borderRadius:9999,padding:"6px 13px",fontSize:12,color:"#333",cursor:"pointer",fontFamily:"Inter,sans-serif"};
  const empty=(icon,title,sub)=>(
    <div style={{background:"#fff",border:"1.5px dashed #e8e8e8",borderRadius:16,padding:"44px 24px",textAlign:"center"}}>
      <div style={{fontSize:30,marginBottom:11}}>{icon}</div>
      <div style={{fontWeight:400,fontSize:15,color:"#000",marginBottom:6,fontFamily:"Inter,sans-serif"}}>{title}</div>
      <div style={{color:"#bbb",fontSize:13,fontWeight:300,fontFamily:"Inter,sans-serif"}}>{sub}</div>
    </div>
  );
  const loading=<div style={{color:"#bbb",fontSize:13,fontWeight:300,fontFamily:"Inter,sans-serif",padding:"20px 2px"}}>Loading…</div>;

  return(
    <div style={{minHeight:"100vh",background:"#fdfdfd"}}>
      <div style={{maxWidth:760,margin:"0 auto",padding:mobile?"22px 14px 80px":"36px 28px 80px"}}>
        <div style={{marginBottom:18}}>
          <h2 style={{fontFamily:"Inter,sans-serif",fontWeight:300,fontSize:mobile?20:26,letterSpacing:-0.3,color:"#000",marginBottom:4}}>What Aiveree remembers</h2>
          <p style={{fontSize:12,color:"#bbb",fontWeight:300,fontFamily:"Inter,sans-serif"}}>Your context is yours. See it, edit it, or forget it — nothing here is a black box.</p>
        </div>

        {/* Tabs */}
        <div style={{display:"flex",gap:6,marginBottom:20,borderBottom:"1px solid #efefef"}}>
          {TABS.map(([id,label])=>(
            <button key={id} onClick={()=>setTab(id)} style={{background:"none",border:"none",borderBottom:tab===id?"2px solid #000":"2px solid transparent",color:tab===id?"#000":"#999",fontSize:13,fontWeight:tab===id?500:300,cursor:"pointer",padding:"8px 10px",marginBottom:-1,fontFamily:"Inter,sans-serif"}}>{label}</button>
          ))}
        </div>

        {/* MEMORY */}
        {tab==="memory"&&(mem===null?loading:mem.length===0?empty("🧠","Nothing remembered yet","As you talk to Aiveree, the things that matter show up here."):(
          <div style={{display:"flex",flexDirection:"column",gap:9}}>
            {mem.map(m=>(
              <div key={m.id} style={card}>
                {editing===m.id?(
                  <div>
                    <textarea value={draft} onChange={e=>setDraft(e.target.value)} rows={3} style={{width:"100%",background:"#fafafa",border:"1px solid #e8e8e8",borderRadius:9,padding:"10px 12px",fontSize:13,color:"#000",outline:"none",fontFamily:"Inter,sans-serif",fontWeight:300,resize:"vertical",boxSizing:"border-box"}}/>
                    <div style={{display:"flex",gap:8,marginTop:9}}>
                      <button onClick={()=>saveEdit(m)} disabled={busy} style={{...btn,opacity:busy?0.6:1}}>Save</button>
                      <button onClick={()=>setEditing(null)} style={ghost}>Cancel</button>
                    </div>
                  </div>
                ):(
                  <div>
                    <p style={{fontSize:mobile?13:14,color:"#111",lineHeight:1.55,fontWeight:400,fontFamily:"Inter,sans-serif",margin:0,marginBottom:9}}>{m.content}</p>
                    <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
                      {m.memory_type&&<span style={{fontSize:10,fontWeight:600,letterSpacing:0.5,textTransform:"uppercase",color:"#999",background:"#f5f5f5",borderRadius:9999,padding:"2px 8px",fontFamily:"Inter,sans-serif"}}>{m.memory_type}</span>}
                      <span style={{fontSize:11,color:"#bbb",fontWeight:300,fontFamily:"Inter,sans-serif"}}>{m.source||"conversation"} · {fmtDate(m.created_at)}</span>
                      <div style={{marginLeft:"auto",display:"flex",gap:7}}>
                        <button onClick={()=>{setEditing(m.id);setDraft(m.content);}} style={{background:"none",border:"none",color:"#555",fontSize:12,fontWeight:500,cursor:"pointer",fontFamily:"Inter,sans-serif"}}>Edit</button>
                        <button onClick={()=>forget(m)} style={{background:"none",border:"none",color:"#c1440e",fontSize:12,fontWeight:500,cursor:"pointer",fontFamily:"Inter,sans-serif"}}>Forget</button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        ))}

        {/* TIMELINE */}
        {tab==="timeline"&&(tl===null?loading:tl.length===0?empty("🗓️","Your timeline is empty","Come back once Aiveree has a few dated memories to group."):(
          <div style={{position:"relative",paddingLeft:mobile?18:22}}>
            <div style={{position:"absolute",left:mobile?4:6,top:6,bottom:6,width:1,background:"#e8e8e8"}}/>
            {tl.map(g=>(
              <div key={g.month} style={{marginBottom:22}}>
                <div style={{position:"relative",marginBottom:12}}>
                  <div style={{position:"absolute",left:mobile?-17:-21,top:3,width:9,height:9,borderRadius:9999,background:"#fff",border:"2px solid #d6d3d1"}}/>
                  <div style={{fontFamily:"Inter,sans-serif",fontWeight:600,fontSize:12,letterSpacing:0.5,textTransform:"uppercase",color:"#999"}}>{monthLabel(g.month)}</div>
                </div>
                <div style={{display:"flex",flexDirection:"column",gap:8}}>
                  {g.items.map(m=>(
                    <div key={m.id} style={card}>
                      <p style={{fontSize:13,color:"#111",lineHeight:1.5,fontWeight:400,fontFamily:"Inter,sans-serif",margin:0}}>{m.summary||m.content}</p>
                      <div style={{fontSize:11,color:"#bbb",fontWeight:300,fontFamily:"Inter,sans-serif",marginTop:5}}>{fmtDate(m.created_at)}</div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ))}

        {/* PROJECTS */}
        {tab==="projects"&&(
          <div>
            <div style={{...card,marginBottom:16}}>
              <div style={{fontWeight:500,fontSize:13,color:"#000",marginBottom:10,fontFamily:"Inter,sans-serif"}}>New project</div>
              <input value={np.name} onChange={e=>setNp({...np,name:e.target.value})} placeholder="Project name (e.g. Seed round)" style={{width:"100%",background:"#fafafa",border:"1px solid #e8e8e8",borderRadius:9,padding:"10px 12px",fontSize:13,color:"#000",outline:"none",fontFamily:"Inter,sans-serif",fontWeight:300,boxSizing:"border-box",marginBottom:8}}/>
              <input value={np.description} onChange={e=>setNp({...np,description:e.target.value})} placeholder="What's this project about? (optional)" onKeyDown={e=>e.key==="Enter"&&addProject()} style={{width:"100%",background:"#fafafa",border:"1px solid #e8e8e8",borderRadius:9,padding:"10px 12px",fontSize:13,color:"#000",outline:"none",fontFamily:"Inter,sans-serif",fontWeight:300,boxSizing:"border-box",marginBottom:10}}/>
              <button onClick={addProject} disabled={busy||!np.name.trim()} style={{...btn,opacity:(busy||!np.name.trim())?0.5:1}}>Add project</button>
            </div>
            {projects===null?loading:projects.length===0?empty("📂","No projects yet","Group the ongoing threads of your work — a raise, a launch, a hire."):(
              <div style={{display:"flex",flexDirection:"column",gap:9}}>
                {projects.map(p=>(
                  <div key={p.id} style={{...card,display:"flex",gap:12,alignItems:"flex-start"}}>
                    <div style={{flex:1}}>
                      <div style={{fontWeight:500,fontSize:14,color:"#000",fontFamily:"Inter,sans-serif",marginBottom:p.description?3:0}}>{p.name}</div>
                      {p.description&&<div style={{fontSize:12,color:"#888",fontWeight:300,lineHeight:1.5,fontFamily:"Inter,sans-serif"}}>{p.description}</div>}
                      <div style={{fontSize:11,color:"#ccc",fontWeight:300,fontFamily:"Inter,sans-serif",marginTop:5}}>Created {fmtDate(p.created_at)}</div>
                    </div>
                    <div style={{display:"flex",flexDirection:"column",alignItems:"flex-end",gap:7}}>
                      <select value={p.status||"active"} onChange={e=>setStatus(p,e.target.value)} style={{background:"#fafafa",border:"1px solid #e8e8e8",borderRadius:9999,padding:"4px 10px",fontSize:11,color:"#555",fontFamily:"Inter,sans-serif",cursor:"pointer",outline:"none"}}>
                        <option value="active">Active</option>
                        <option value="paused">Paused</option>
                        <option value="done">Done</option>
                        <option value="archived">Archived</option>
                      </select>
                      <button onClick={()=>delProject(p)} style={{background:"none",border:"none",color:"#c1440e",fontSize:11,fontWeight:500,cursor:"pointer",fontFamily:"Inter,sans-serif"}}>Delete</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Projects({projects,onSelectProject,onNewProject,mobile}){
  return(
    <div style={{minHeight:"100vh",background:"#fdfdfd"}}>
      <div style={{maxWidth:760,margin:"0 auto",padding:mobile?"22px 14px 80px":"36px 28px 80px"}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:24}}>
          <div>
            <h2 style={{fontFamily:"Inter,sans-serif",fontWeight:300,fontSize:mobile?20:26,letterSpacing:-0.3,color:"#000",marginBottom:4}}>Your workspaces</h2>
            <p style={{fontSize:12,color:"#bbb",fontWeight:300,fontFamily:"Inter,sans-serif"}}>Every goal you've brought to Aiveree.</p>
          </div>
          <button onClick={onNewProject} style={{background:"#000",border:"none",borderRadius:9999,padding:"8px 16px",fontSize:12,color:"#fff",fontWeight:500,cursor:"pointer",fontFamily:"Inter,sans-serif"}}>+ New workspace</button>
        </div>
        {projects.length===0?(
          <div style={{background:"#fff",border:"1.5px dashed #e8e8e8",borderRadius:16,padding:"44px 24px",textAlign:"center"}}>
            <div style={{fontSize:32,marginBottom:11}}>✨</div>
            <div style={{fontWeight:400,fontSize:15,color:"#000",marginBottom:6,fontFamily:"Inter,sans-serif"}}>No workspaces yet</div>
            <div style={{color:"#bbb",fontSize:13,marginBottom:18,fontWeight:300,fontFamily:"Inter,sans-serif"}}>Tell Aiveree your goal and your team gets to work.</div>
            <button onClick={onNewProject} style={{background:"#000",border:"none",borderRadius:9999,padding:"10px 22px",fontSize:13,color:"#fff",fontWeight:500,cursor:"pointer",fontFamily:"Inter,sans-serif"}}>Tell Aiveree your goal</button>
          </div>
        ):(
          <div style={{display:"flex",flexDirection:"column",gap:9}}>
            {projects.map(p=>{
              const dc=getDomainColor(p.domain_id);
              return(
                <div key={p.id} onClick={()=>onSelectProject(p)} style={{background:"#fff",border:"1px solid #e8e8e8",borderRadius:12,padding:mobile?13:"15px 18px",cursor:"pointer",display:"flex",gap:11,alignItems:"flex-start"}}
                  onMouseEnter={e=>{e.currentTarget.style.borderColor=`${dc}40`;}}
                  onMouseLeave={e=>{e.currentTarget.style.borderColor="#e8e8e8";}}>
                  <div style={{width:36,height:36,borderRadius:9,background:`${dc}12`,border:`1px solid ${dc}20`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:16,flexShrink:0}}>{getDomainEmoji(p.domain_id)}</div>
                  <div style={{flex:1}}>
                    <div style={{fontWeight:500,fontSize:13,color:"#000",marginBottom:3,fontFamily:"Inter,sans-serif"}}>{p.name||p.goal}</div>
                    <div style={{fontSize:11,color:"#bbb",fontFamily:"Inter,sans-serif",fontWeight:300}}>{getDomainLabel(p.domain_id)} · {new Date(p.created_at).toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric"})}</div>
                  </div>
                  <span style={{fontSize:13,color:"#ddd",flexShrink:0}}>→</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── APP ──────────────────────────────────────────────────────────────────────
// ─── AIVEREE COMMUNITY (Phase 2: real, login-gated members area) ──────────────
const CLUB_CSS=`
.club{--paper:#f7f5f0;--white:#fffefa;--ink:#26342d;--green:#263c32;--muted:#656e65;--line:#d5d9cf;--soft:#e7ebe2;--cream:#ebe7d9;background:var(--paper);color:var(--ink);min-height:100vh;font:15px/1.6 'DM Sans',Arial,sans-serif;}
.club *{box-sizing:border-box;}
.club .eyebrow{font-size:11px;letter-spacing:1.6px;font-weight:600;text-transform:uppercase;color:#6a7568;margin:0 0 10px;}
.club h1{font:400 clamp(30px,3.4vw,46px)/1.12 Manrope,sans-serif;letter-spacing:-1.4px;margin:0 0 10px;}
.club h2{font:400 26px/1.2 Manrope,sans-serif;letter-spacing:-.8px;margin:0 0 14px;}
.club h3{font:500 20px/1.3 Manrope,sans-serif;letter-spacing:-.4px;margin:0 0 10px;}
.club em{font-family:Georgia,serif;font-style:italic;color:#687962;}
.club p{margin:0 0 12px;}
.club a{color:inherit;}
.club .muted{color:var(--muted);}
.club .small{font-size:13px;color:var(--muted);line-height:1.6;}
.club button{font:inherit;cursor:pointer;background:none;border:0;color:inherit;}
.club .btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:10px 20px;border:1px solid var(--green);font-size:14px;font-weight:500;}
.club .btn:hover{background:#526454;color:#fff;}
.club .btn.dark{background:var(--green);color:var(--white);}
.club .btn.light{border-color:#bcc7b6;}
.club .btn.full{width:100%;}
.club .tlink{border-bottom:1px solid currentColor;padding-bottom:3px;font-size:14px;}
.club .shell{display:grid;grid-template-columns:260px 1fr;min-height:100vh;}
.club .sidebar{border-right:1px solid var(--line);padding:26px 22px;position:sticky;top:0;height:100vh;overflow:auto;}
.club .sidebar nav{display:flex;flex-direction:column;gap:2px;margin:14px 0;}
.club .sidebar nav button{text-align:left;padding:11px 13px;font-size:14.5px;border-radius:2px;color:#3b453c;}
.club .sidebar nav button.active{background:var(--green);color:var(--white);}
.club .side-note{margin-top:22px;padding-top:20px;border-top:1px solid var(--line);}
.club .side-note h4{font:500 16px Manrope,sans-serif;margin:8px 0;}
.club .main{padding:40px 5% 80px;max-width:1040px;}
.club .page-top{display:flex;justify-content:space-between;align-items:flex-end;gap:24px;margin-bottom:26px;flex-wrap:wrap;}
.club .callout{background:var(--soft);padding:18px 20px;margin:0 0 22px;}
.club .callout strong{font-weight:600;}
.club .chips{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 20px;}
.club .chip{border:1px solid #c7cfc1;padding:8px 13px;font-size:13px;}
.club .chip.active{background:var(--green);color:#fff;border-color:var(--green);}
.club .grid{display:grid;grid-template-columns:1fr 1fr;gap:16px;}
.club .card{background:var(--white);border:1px solid var(--line);padding:22px;}
.club .card .tag{display:inline-block;font-size:11px;letter-spacing:.6px;background:var(--soft);padding:3px 9px;margin-bottom:10px;}
.club .card h3{font-size:19px;margin-bottom:8px;}
.club .personline{display:flex;align-items:center;gap:11px;margin-bottom:12px;}
.club .avatar{width:38px;height:38px;flex-shrink:0;border-radius:50%;background:#dfe4da;color:#485347;display:grid;place-items:center;font:600 13px Manrope,sans-serif;}
.club .personline strong{display:block;font-weight:600;font-size:14px;}
.club .personline small{color:var(--muted);font-size:12px;}
.club .card-foot{display:flex;gap:16px;margin-top:14px;padding-top:12px;border-top:1px solid var(--line);}
.club .card-foot button{font-size:13px;border-bottom:1px solid currentColor;padding-bottom:2px;}
.club .welcome{background:var(--green);color:var(--paper);padding:34px;display:grid;grid-template-columns:1.2fr 1fr;gap:28px;align-items:center;margin-bottom:26px;}
.club .welcome img{width:100%;height:100%;object-fit:cover;min-height:180px;}
.club .welcome h2{color:var(--white);}
.club .welcome .btn{background:var(--white);border-color:var(--white);color:var(--green);}
.club .actions{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-bottom:28px;}
.club .action-card{text-align:left;border:1px solid var(--line);padding:18px;background:var(--white);}
.club .action-card:hover{border-color:var(--green);}
.club .action-card .sym{font:500 20px Manrope,sans-serif;color:#607456;}
.club .action-card h3{font-size:17px;margin:8px 0 5px;}
.club .member-grid{display:grid;grid-template-columns:1fr 1fr;gap:16px;}
.club .search{width:100%;border:1px solid #aebba7;padding:12px 13px;margin-bottom:14px;background:transparent;}
.club .label{display:block;font-size:11px;letter-spacing:1px;color:var(--muted);text-transform:uppercase;margin:14px 0 4px;}
.club .empty{color:var(--muted);padding:26px;border:1px dashed var(--line);text-align:center;}
.club .ov{position:fixed;inset:0;background:#10251dcc;backdrop-filter:blur(4px);z-index:1000;display:flex;align-items:flex-start;justify-content:center;padding:34px 16px;overflow:auto;}
.club .modal{background:var(--paper);max-width:620px;width:100%;padding:34px;position:relative;}
.club .modal .x{position:absolute;right:14px;top:12px;font-size:26px;width:34px;height:34px;}
.club .modal label{display:block;margin:16px 0 6px;font-size:13px;}
.club .modal input,.club .modal textarea,.club .modal select{width:100%;border:1px solid #aebba7;padding:11px 12px;background:transparent;font:inherit;}
.club .modal textarea{min-height:90px;resize:vertical;}
.club .modal .row{display:flex;gap:10px;margin-top:20px;flex-wrap:wrap;}
.club .notice{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);background:var(--green);color:var(--cream);padding:11px 18px;font-size:13px;z-index:1100;}
.club .reply{background:var(--white);border:1px solid var(--line);padding:12px 14px;margin:8px 0;}
.club .progress-list{list-style:none;padding:0;margin:0;}
.club .progress-list li{display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--line);font-size:14px;}
@media(max-width:860px){
  .club .shell{grid-template-columns:1fr;}
  .club .sidebar{position:static;height:auto;border-right:0;border-bottom:1px solid var(--line);padding:16px 5%;}
  .club .sidebar nav{flex-direction:row;overflow:auto;gap:4px;}
  .club .sidebar nav button{white-space:nowrap;}
  .club .side-note,.club .sidebar .eyebrow{display:none;}
  .club .main{padding:28px 5% 70px;}
  .club .grid,.club .member-grid,.club .actions,.club .welcome{grid-template-columns:1fr;}
}
`;

const CLUB_TABS=[["home","Your space"],["stories","Stories & small wins"],["ask","Ask the club"],["people","Coffee connections"],["sessions","The working hour"],["chapter","My next chapter"]];
const CLUB_SESSIONS=[
  {id:"hour",title:"The working hour",kind:"FOCUSED WORK · ONLINE",duration:"60 minutes",desc:"Bring one thing you want to move forward. Leave with a next step."},
  {id:"coffee",title:"Coffee & a next step",kind:"SMALL GROUP · ONLINE",duration:"30 minutes",desc:"A friendly conversation around a question, challenge or new direction."},
  {id:"share",title:"Show what’s taking shape",kind:"SHARING & FEEDBACK · ONLINE",duration:"45 minutes",desc:"Bring an unfinished idea or a small win. Listening is welcome too."},
];
const CLUB_FOCUS=["Starting something","New directions","Creative projects"];
const cfetch=async(action,payload={})=>{try{const r=await apiFetch("/.netlify/functions/community",{action,...payload});return await r.json();}catch{return{error:"network"};}};

function Community({user,mobile,onExit}){
  const[tab,setTab]=useState("home");
  const[profile,setProfile]=useState(null);
  const[posts,setPosts]=useState([]);
  const[people,setPeople]=useState([]);
  const[saves,setSaves]=useState([]);
  const[conns,setConns]=useState({incoming:[],outgoing:[]});
  const[filter,setFilter]=useState("All");
  const[search,setSearch]=useState("");
  const[modal,setModal]=useState(null);
  const[notice,setNotice]=useState("");
  const[busy,setBusy]=useState(false);
  const toast=(t)=>{setNotice(t);setTimeout(()=>setNotice(""),3500);};

  useEffect(()=>{setFilter("All");load();},[tab]);// eslint-disable-line
  async function load(){
    if(tab==="home"){const p=await cfetch("profile_get");setProfile(p.profile||null);const s=await cfetch("posts_list",{post_type:"story"});setPosts(s.posts||[]);}
    else if(tab==="stories"){const s=await cfetch("posts_list",{post_type:"story",category:filter});setPosts(s.posts||[]);const sv=await cfetch("saves_list");setSaves(sv.saves||[]);}
    else if(tab==="ask"){const s=await cfetch("posts_list",{post_type:"ask",category:filter});setPosts(s.posts||[]);}
    else if(tab==="people"){const r=await cfetch("people_list",{focus:filter,q:search});setPeople(r.people||[]);const c=await cfetch("connection_list");setConns(c);}
    else if(tab==="chapter"){const p=await cfetch("profile_get");setProfile(p.profile||null);const sv=await cfetch("saves_list");setSaves(sv.saves||[]);const c=await cfetch("connection_list");setConns(c);}
    else if(tab==="sessions"){const sv=await cfetch("saves_list");setSaves(sv.saves||[]);}
  }
  const reFilter=async(f)=>{setFilter(f);if(tab==="stories"||tab==="ask"){const s=await cfetch("posts_list",{post_type:tab==="ask"?"ask":"story",category:f});setPosts(s.posts||[]);}if(tab==="people"){const r=await cfetch("people_list",{focus:f,q:search});setPeople(r.people||[]);}};

  const saveToggle=async(id,kind)=>{const r=await cfetch("save_toggle",{item_id:id,kind});const sv=await cfetch("saves_list");setSaves(sv.saves||[]);toast(r.saved?"Saved for later.":"Removed from saved.");};
  const avatar=(n)=>(<span className="avatar">{(n||"?").slice(0,2).toUpperCase()}</span>);

  // ── modals ──
  const openCompose=(type)=>setModal({type:"compose",post_type:type,form:{}});
  const openPost=async(id)=>{const r=await cfetch("post_get",{id});if(r.post)setModal({type:"post",post:r.post,replies:r.replies||[],is_mine:r.is_mine});};
  const openPerson=(p)=>setModal({type:"person",person:p});
  const openProfile=()=>setModal({type:"profile",form:{...(profile||{})}});

  async function submitCompose(f,post_type){
    if(!f.title||!f.body){toast("Add a title and a little detail.");return;}
    setBusy(true);await cfetch("post_create",{post_type,category:f.category,title:f.title,body:f.body,lesson:f.lesson,next_step:f.next_step,need:f.need});setBusy(false);
    setModal(null);setTab(post_type==="ask"?"ask":"stories");toast("Shared with the club.");const s=await cfetch("posts_list",{post_type});setPosts(s.posts||[]);
  }
  async function submitProfile(f){setBusy(true);const r=await cfetch("profile_save",f);setBusy(false);setProfile(r.profile||f);setModal(null);toast("Your introduction is saved.");}
  async function submitReply(post_id,text){if(!text.trim())return;await cfetch("reply_create",{post_id,body:text});const r=await cfetch("post_get",{id:post_id});setModal({type:"post",post:r.post,replies:r.replies||[],is_mine:r.is_mine});toast("Reply added.");}
  async function submitConnect(to_user,message,format){setBusy(true);await cfetch("connection_request",{to_user,message,format});setBusy(false);setModal({type:"connected"});}
  async function respond(id,decision){await cfetch("connection_respond",{id,decision});const c=await cfetch("connection_list");setConns(c);toast(decision==="accepted"?"Introduction accepted.":"Introduction declined.");}
  async function submitReport(post_id,reason,detail){await cfetch("report_create",{post_id,reason,detail});setModal({type:"reported"});}

  const PostCard=({p})=>(
    <article className="card">
      <div className="personline">{avatar(p.author_name)}<div><strong>{p.author_name||"A member"}</strong><small>{p.author_focus||"Member"}</small></div></div>
      {p.category&&<span className="tag">{p.category}</span>}
      <h3>{p.title}</h3>
      <p className="muted">{(p.body||"").slice(0,190)}{(p.body||"").length>190?"…":""}</p>
      <div className="card-foot">
        <button onClick={()=>openPost(p.id)}>{p.type==="ask"?"Offer a perspective":"Read the story"}</button>
        <button onClick={()=>saveToggle(p.id,"post")}>{saves.includes(p.id)?"Saved":"Save for later"}</button>
      </div>
    </article>
  );

  return(
    <div className="club">
      <style>{CLUB_CSS}</style>
      {notice&&<div className="notice">{notice}</div>}
      <div className="shell">
        <aside className="sidebar">
          <p className="eyebrow">Your place in the club</p>
          <nav>{CLUB_TABS.map(([id,label])=>(<button key={id} className={tab===id?"active":""} onClick={()=>setTab(id)}>{label}</button>))}</nav>
          <div className="side-note">
            <span style={{color:"#607456"}}>✧</span>
            <h4>You belong while you’re figuring it out.</h4>
            <p className="small">Share a little. Listen first. Take this at your pace.</p>
            <button className="tlink" style={{fontSize:13}} onClick={()=>setModal({type:"guidelines"})}>Our club agreement</button>
          </div>
          <div style={{marginTop:18}}><button className="tlink" style={{fontSize:13}} onClick={()=>setModal({type:"privacy"})}>Privacy &amp; your data</button></div>
          {onExit&&<div style={{marginTop:14}}><button className="tlink" style={{fontSize:13}} onClick={onExit}>← Back to AIVEREE</button></div>}
        </aside>

        <main className="main">
          {/* HOME */}
          {tab==="home"&&(<>
            <p className="eyebrow">Your space</p>
            <h1>Your next chapter<br/>has <em>company.</em></h1>
            <p className="muted" style={{marginBottom:24}}>A little support. A useful conversation. One step forward.</p>
            <div className="welcome">
              <div>
                <p className="eyebrow" style={{color:"#b9c7b1"}}>A place to begin</p>
                <h2>{profile?`Good to have you here, ${profile.name}.`:"You don’t need it all figured out."}</h2>
                <p style={{color:"#d0d9cc"}}>{profile?profile.working_towards:"Tell the club what you’re working towards, what would help, and what you can offer. A few honest words are enough."}</p>
                <button className="btn" onClick={openProfile}>{profile?"Edit my introduction":"Introduce yourself"}</button>
              </div>
              <img src="/aiv/community.webp" alt="Members sharing ideas"/>
            </div>
            <div className="actions">
              <button className="action-card" onClick={()=>openCompose("ask")}><span className="sym">?</span><h3>A fresh perspective</h3><p className="small">Ask a question. Let someone help.</p></button>
              <button className="action-card" onClick={()=>setTab("people")}><span className="sym">✧</span><h3>A useful connection</h3><p className="small">Find shared interests and experience.</p></button>
              <button className="action-card" onClick={()=>openCompose("story")}><span className="sym">+</span><h3>A moment worth sharing</h3><p className="small">A small win, a lesson or a first step.</p></button>
            </div>
            <h2>Stories from the journey</h2>
            <div className="grid">{posts.length?posts.slice(0,2).map(p=><PostCard key={p.id} p={p}/>):<div className="empty">Be the first to share a story. Tap “A moment worth sharing”.</div>}</div>
          </>)}

          {/* STORIES / ASK */}
          {(tab==="stories"||tab==="ask")&&(()=>{const story=tab==="stories";const cats=story?["All","Small wins","Honest lessons","Work in progress","Saved"]:["All","Feedback","Experience","A thinking partner"];
            let list=posts;if(filter==="Saved")list=posts.filter(p=>saves.includes(p.id));
            return(<>
              <div className="page-top"><div><p className="eyebrow">{story?"Stories & small wins":"Ask the club"}</p><h1>{story?<>Every step has<br/><em>a story.</em></>:<>A question is<br/><em>a good beginning.</em></>}</h1></div><button className="btn dark" onClick={()=>openCompose(story?"story":"ask")}>{story?"Share your story":"Ask for support"}</button></div>
              <div className="callout"><strong>{story?"The unfinished parts belong here too.":"Make it easy for someone to help."}</strong><p className="small" style={{margin:"6px 0 0"}}>{story?"No perfect results required. A lesson from something that didn’t work can help someone else.":"Give a little context, ask one clear question, and say whether you want feedback, experience or a thinking partner."}</p></div>
              <div className="chips">{cats.map(c=><button key={c} className={`chip ${filter===c?"active":""}`} onClick={()=>reFilter(c)}>{c}</button>)}</div>
              <div className="grid">{list.length?list.map(p=><PostCard key={p.id} p={p}/>):<div className="empty">Nothing here yet. Try another filter or share something of your own.</div>}</div>
            </>);})()}

          {/* PEOPLE */}
          {tab==="people"&&(<>
            <p className="eyebrow">Coffee connections</p><h1>Good company.<br/><em>Shared possibilities.</em></h1>
            <div className="callout"><strong>A conversation starts with two yeses.</strong><p className="small" style={{margin:"6px 0 0"}}>Explore a profile, write a short introduction and let the other person choose whether to connect. Contact details stay private.</p></div>
            {conns.incoming.filter(c=>c.status==="requested").length>0&&(
              <div style={{marginBottom:18}}><p className="eyebrow">Someone would like to connect</p>
                {conns.incoming.filter(c=>c.status==="requested").map(c=>(
                  <div key={c.id} className="card" style={{marginBottom:10}}><strong>{c.from_name||"A member"}</strong><p className="small" style={{margin:"6px 0 10px"}}>{c.message}</p><div className="row" style={{marginTop:0}}><button className="btn dark" onClick={()=>respond(c.id,"accepted")}>Accept</button><button className="btn light" onClick={()=>respond(c.id,"declined")}>Not now</button></div></div>
                ))}
              </div>)}
            <input className="search" placeholder="Try photography, planning or writing" value={search} onChange={e=>setSearch(e.target.value)} onKeyDown={e=>{if(e.key==="Enter")reFilter(filter);}}/>
            <div className="chips">{["All",...CLUB_FOCUS].map(c=><button key={c} className={`chip ${filter===c?"active":""}`} onClick={()=>reFilter(c)}>{c}</button>)}</div>
            <div className="member-grid">{people.length?people.map(p=>(
              <article key={p.person_id} className="card">{avatar(p.name)}<h3 style={{marginTop:10}}>{p.name}</h3><p className="small">{p.focus||"Member"}</p><span className="label">Working towards</span><p className="muted" style={{margin:"0 0 8px"}}>{p.working_towards}</p>{p.offer&&<><span className="label">Can offer</span><p className="muted" style={{margin:0}}>{p.offer}</p></>}<div style={{marginTop:12}}><button className="btn light" onClick={()=>openPerson(p)}>Meet {p.name}</button></div></article>
            )):<div className="empty">No members to show yet. As people introduce themselves, they’ll appear here.</div>}</div>
          </>)}

          {/* SESSIONS */}
          {tab==="sessions"&&(<>
            <p className="eyebrow">The working hour</p><h1>Make space.<br/><em>Move forward together.</em></h1>
            <p className="muted" style={{marginBottom:20}}>Small, welcoming sessions for focused work, fresh perspectives and honest progress. Dates to be announced.</p>
            {CLUB_SESSIONS.map(s=>(
              <div key={s.id} className="card" style={{marginBottom:12}}><p className="eyebrow">{s.kind} · {s.duration}</p><h3>{s.title}</h3><p className="muted">{s.desc}</p><button className="btn light" onClick={()=>saveToggle(s.id,"session")}>{saves.includes(s.id)?"Saved to my preview":"Save my interest"}</button></div>
            ))}
            <p className="small">Saving records your interest; it doesn’t reserve a place. Cameras and sharing will be optional.</p>
          </>)}

          {/* CHAPTER */}
          {tab==="chapter"&&(<>
            <div className="page-top"><div><p className="eyebrow">My next chapter</p><h1>Your journey.<br/><em>Your pace.</em></h1></div><button className="btn" onClick={openProfile}>{profile?"Edit introduction":"Write an introduction"}</button></div>
            <div className="grid">
              <article className="card"><p className="eyebrow">{profile?"Your introduction":"Start where you are"}</p><h2>{profile?profile.name:"A few words are enough."}</h2>{profile?(<>
                <span className="label">Working towards</span><p className="muted">{profile.working_towards||"—"}</p>
                <span className="label">Could use help with</span><p className="muted">{profile.need||"Still figuring this out."}</p>
                <span className="label">Can offer</span><p className="muted">{profile.offer||"A fresh perspective and a willingness to listen."}</p>
                <span className="tag">{profile.visibility==="private"?"Only me":"Members only"}</span>
              </>):<p className="muted">You can listen and explore before introducing yourself. There’s no deadline for joining in.</p>}</article>
              <div>
                <article className="card" style={{marginBottom:16}}><h3>Your introductions</h3><p className="small">{conns.outgoing.length} sent · {conns.incoming.length} received</p>{conns.outgoing.slice(0,4).map(c=>(<p key={c.id} className="small" style={{margin:"6px 0 0"}}>To a member · <span className="muted">{c.status}</span></p>))}</article>
                <article className="card"><h3>Saved places</h3><p className="small">{saves.length} saved stories, requests or sessions.</p><button className="tlink" style={{fontSize:13,marginTop:8}} onClick={()=>setTab("stories")}>Browse stories</button></article>
              </div>
            </div>
          </>)}
        </main>
      </div>

      {/* ── MODALS ── */}
      {modal&&(
        <div className="ov" onClick={()=>setModal(null)}>
          <div className="modal" onClick={e=>e.stopPropagation()}>
            <button className="x" onClick={()=>setModal(null)}>×</button>

            {modal.type==="compose"&&(()=>{const story=modal.post_type==="story";const f=modal.form;const set=(k,v)=>setModal(m=>({...m,form:{...m.form,[k]:v}}));return(<>
              <h2>{story?"Your story starts here.":"What would help you move forward?"}</h2>
              <p className="small">{story?"A small win, an honest lesson or something still taking shape.":"A little context and one clear question give people a way to help."}</p>
              <label>{story?"What are you sharing?":"What kind of support?"}</label>
              <select value={f.category||""} onChange={e=>set("category",e.target.value)}>{(story?["Small wins","Honest lessons","Work in progress"]:["Feedback","Experience","A thinking partner"]).map(c=><option key={c}>{c}</option>)}</select>
              <label>{story?"Give your story a title":"Your question"}</label><input value={f.title||""} onChange={e=>set("title",e.target.value)}/>
              <label>{story?"What happened? What did you try?":"A little context"}</label><textarea value={f.body||""} onChange={e=>set("body",e.target.value)}/>
              {story&&(<><label>What did you learn? (optional)</label><textarea value={f.lesson||""} onChange={e=>set("lesson",e.target.value)}/><label>Your next step (optional)</label><input value={f.next_step||""} onChange={e=>set("next_step",e.target.value)}/></>)}
              <label>What would help from the club? (optional)</label><input value={f.need||""} onChange={e=>set("need",e.target.value)}/>
              <p className="small" style={{marginTop:12}}>Shared with signed-in members. Be kind and specific.</p>
              <div className="row"><button className="btn dark" disabled={busy} onClick={()=>submitCompose(f,modal.post_type)}>{busy?"Sharing…":`Share my ${story?"story":"question"}`}</button></div>
            </>);})()}

            {modal.type==="post"&&(()=>{const p=modal.post;return(<>
              <div className="personline" style={{marginTop:10}}>{avatar(p.author_name)}<div><strong>{p.author_name}</strong><small>{p.author_focus||"Member"}</small></div></div>
              <h2>{p.title}</h2><p>{p.body}</p>
              {p.lesson&&<><h3>What I learned</h3><p className="muted">{p.lesson}</p></>}
              {p.next_step&&<><h3>My next step</h3><p className="muted">{p.next_step}</p></>}
              {p.need&&<><h3>What would help</h3><p className="muted">{p.need}</p></>}
              <div className="card-foot" style={{borderTop:0,paddingTop:0}}><button onClick={()=>saveToggle(p.id,"post")}>{saves.includes(p.id)?"Remove from saved":"Save for later"}</button><button onClick={()=>setModal({type:"report",post_id:p.id})}>Report a concern</button></div>
              <h3 style={{marginTop:24}}>Offer a perspective</h3><p className="small">Be kind and specific. Share experience without assuming it fits everyone.</p>
              {modal.replies.map((r,i)=>(<div key={i} className="reply"><strong style={{fontSize:13}}>{r.author_name}</strong><p className="small" style={{margin:"5px 0 0",color:"var(--ink)"}}>{r.body}</p></div>))}
              <ReplyBox onSend={t=>submitReply(p.id,t)}/>
            </>);})()}

            {modal.type==="person"&&(()=>{const p=modal.person;return(<>
              <p className="eyebrow" style={{marginTop:8}}>A member · {p.focus||""}</p><h2>{p.name}</h2>
              <span className="label">Working towards</span><p className="muted">{p.working_towards}</p>
              {p.offer&&<><span className="label">Can offer</span><p className="muted">{p.offer}</p></>}
              {p.need&&<><span className="label">Could use help with</span><p className="muted">{p.need}</p></>}
              <div className="callout" style={{marginTop:18}}><strong>A possible conversation</strong><p className="small" style={{margin:"6px 0 0"}}>Share what interested you and one question you’d enjoy exploring together. They choose whether to accept before anything opens.</p></div>
              <ConnectBox onSend={(m,fmt)=>submitConnect(p.person_id,m,fmt)} busy={busy}/>
            </>);})()}

            {modal.type==="connected"&&(<><h2>A thoughtful beginning.</h2><p>Your introduction has been sent. The other member chooses whether to accept before a conversation opens. They can decline or report unwanted contact.</p><div className="row"><button className="btn dark" onClick={()=>setModal(null)}>Done</button></div></>)}

            {modal.type==="profile"&&(()=>{const f=modal.form;const set=(k,v)=>setModal(m=>({...m,form:{...m.form,[k]:v}}));return(<>
              <h2>My next chapter</h2><p className="small">Introduce yourself in your own words. You can change this any time.</p>
              <label>First name or display name</label><input value={f.name||""} onChange={e=>set("name",e.target.value)}/>
              <label>Your focus</label><select value={f.focus||CLUB_FOCUS[0]} onChange={e=>set("focus",e.target.value)}>{CLUB_FOCUS.map(c=><option key={c}>{c}</option>)}</select>
              <label>I’m working towards…</label><textarea value={f.working_towards||""} onChange={e=>set("working_towards",e.target.value)}/>
              <label>I could use help with… (optional)</label><textarea value={f.need||""} onChange={e=>set("need",e.target.value)}/>
              <label>Something I can offer… (optional)</label><textarea value={f.offer||""} onChange={e=>set("offer",e.target.value)}/>
              <label>Profile visibility</label><select value={f.visibility||"members"} onChange={e=>set("visibility",e.target.value)}><option value="members">Members only</option><option value="private">Only me</option></select>
              <p className="small" style={{marginTop:10}}>“Only me” keeps you out of the member directory. You can still read and post.</p>
              <div className="row"><button className="btn dark" disabled={busy||!f.name||!f.working_towards} onClick={()=>submitProfile(f)}>{busy?"Saving…":"Save my introduction"}</button></div>
            </>);})()}

            {modal.type==="report"&&(()=>{let reason="Unkind or inappropriate behaviour";let detail="";return(<>
              <h2>Raise a concern</h2><p className="small">A member of the team would review this privately. Reports don’t appear on the story.</p>
              <label>Reason</label><select defaultValue={reason} onChange={e=>reason=e.target.value}>{["Unkind or inappropriate behaviour","Unwanted promotion","Privacy concern","Something else"].map(r=><option key={r}>{r}</option>)}</select>
              <label>Anything to add? (optional)</label><textarea onChange={e=>detail=e.target.value}/>
              <div className="row"><button className="btn dark" onClick={()=>submitReport(modal.post_id,reason,detail)}>Send report</button></div>
            </>);})()}

            {modal.type==="reported"&&(<><h2>Thank you.</h2><p>Your report has been logged for review. We take care of the community together.</p><div className="row"><button className="btn dark" onClick={()=>setModal(null)}>Close</button></div></>)}

            {modal.type==="guidelines"&&(<><h2>Look after each other.</h2><p>This is the kind of club we want to build together.</p><ul className="small" style={{lineHeight:1.9}}><li>Be welcoming. People arrive with different goals and confidence.</li><li>Offer useful, specific feedback. Ask before giving advice.</li><li>Share your own experience. Avoid claims you can’t support.</li><li>Respect privacy. Don’t copy someone’s story elsewhere without permission.</li><li>No unsolicited sales pitches, harassment or pressure to connect.</li><li>Report anything that doesn’t sit right. We review every report.</li></ul></>)}

            {modal.type==="privacy"&&(<><h2>Your space. Your choice.</h2><p className="small">Your introduction, posts, replies and saved items are stored in your AIVEREE account. Members-only posts are visible to signed-in members. “Only me” profiles stay out of the member directory.</p><ul className="small" style={{lineHeight:1.9}}><li>Introductions are accepted by both people before a conversation opens.</li><li>You can edit your introduction any time.</li><li>Reports go to the team for review; moderation and blocking will expand as the club grows.</li></ul></>)}
          </div>
        </div>
      )}
    </div>
  );
}

function ReplyBox({onSend}){const[t,setT]=useState("");return(<div style={{marginTop:12}}><textarea value={t} onChange={e=>setT(e.target.value)} placeholder="Your response" style={{width:"100%",border:"1px solid #aebba7",padding:"11px 12px",minHeight:70,background:"transparent",font:"inherit"}}/><div style={{marginTop:8}}><button className="btn dark" onClick={()=>{if(t.trim()){onSend(t);setT("");}}}>Add reply</button></div></div>);}
function ConnectBox({onSend,busy}){const[m,setM]=useState("");const[fmt,setFmt]=useState("A short online coffee");return(<div style={{marginTop:16}}><label style={{display:"block",margin:"0 0 6px",fontSize:13}}>What would you like to connect about?</label><textarea value={m} onChange={e=>setM(e.target.value)} style={{width:"100%",border:"1px solid #aebba7",padding:"11px 12px",minHeight:80,background:"transparent",font:"inherit"}}/><label style={{display:"block",margin:"14px 0 6px",fontSize:13}}>Preferred format</label><select value={fmt} onChange={e=>setFmt(e.target.value)} style={{width:"100%",border:"1px solid #aebba7",padding:"11px 12px",background:"transparent",font:"inherit"}}><option>A short online coffee</option><option>A written conversation</option></select><div style={{marginTop:16}}><button className="btn dark" disabled={busy||!m.trim()} onClick={()=>onSend(m,fmt)}>Send introduction</button></div></div>);}

export default function App(){
  const mobile=useIsMobile();
  const[screen,setScreen]=useState("home");
  const[intel,setIntel]=useState(()=>getLocalIntel());
  const[actPrefill,setActPrefill]=useState("");
  const[user,setUser]=useState(null);
  const[projects,setProjects]=useState(()=>getProjects());
  const[selectedDomain,setSelectedDomain]=useState(null);
  const[initialIdea,setInitialIdea]=useState(null);
  const[pendingIntel,setPendingIntel]=useState(null);
  const[credits,setCredits]=useState(()=>getCredits());
  const globalAudioRef=useRef(null);

  useEffect(()=>{if(intel?.onboarding_complete&&user)setScreen("dashboard")},[]);

  // Restore an existing session (or complete an OAuth redirect) on load.
  useEffect(()=>{(async()=>{
    await completeOAuthIfPresent();
    const restored=await restoreSession();
    if(restored?.user?.id){
      const u={ id:restored.user.id, email:restored.user.email, name:restored.profile?.name||restored.user.user_metadata?.name||restored.user.email?.split("@")[0] };
      setUser(u);
      const li=getLocalIntel();
      if(li?.onboarding_complete){setIntel(li);setScreen("dashboard");}
      // Sync credits from the server (authoritative).
      try{ const cr=await apiFetch("/.netlify/functions/credits",{action:"get"}); const cd=await cr.json(); if(typeof cd.credits==="number"){saveCredits(cd.credits);setCredits(cd.credits);} }catch{}
    }
  })()},[]);

  // Stop all audio when screen changes to prevent overlap
  useEffect(()=>{
    if(globalAudioRef.current){globalAudioRef.current.pause();globalAudioRef.current.currentTime=0;}
  },[screen]);

  const startOnboarding=(domain,idea)=>{setSelectedDomain(domain||null);setInitialIdea(idea||null);setScreen("onboarding");};
  const handleOnboardingComplete=pi=>{setPendingIntel(pi);setScreen("auth");};

  const handleAuth=async(u,i)=>{
    setUser(u);setIntel(i);setScreen("dashboard");

    // Local project for immediate display
    const localProj={id:Date.now(),goal:i.goal?.split(" | ")[0]||"",domain_id:i.domain_id,created_at:new Date().toISOString(),name:(i.goal||"").slice(0,60)};
    const updated=[localProj,...getProjects()];
    saveProjects(updated);setProjects(updated);

    // Wire into backend asynchronously — don't block the dashboard
    setTimeout(async()=>{
      try {
        // 1. Create user profile
        await createUserProfile(u.id, { name:u.name, email:u.email });

        // 2. Create goal
        const goal = await createGoal(u.id, { goal:i.goal?.split(" | ")[0], domain_id:i.domain_id });

        // 3. Create project
        const project = goal ? await createProject(u.id, goal.id, { goal:i.goal?.split(" | ")[0], domain_id:i.domain_id }) : null;

        // 4. Initialise user state
        await initUserState(u.id, i.domain_id);

        // 5. Extract memories from onboarding conversation
        if (i.conversation?.length) {
          await extractMemories(u.id, i.conversation, project?.id);
        }

        // 6. Fire sign-up and goal-created events
        await fireEvent("user.signed_up", u.id, { domain: i.domain_id, goal_preview: i.goal?.slice(0,100) }, project?.id);
        if (goal) await fireEvent("goal.created", u.id, { goal_id: goal.id, title: goal.title }, project?.id);

        // 7. Ask for WhatsApp number and voice/text preference
        const waResult = await requestPhoneNumber(u.name);
        if (waResult?.phone) {
          await supabase.from('profiles').update({
            whatsapp_number: waResult.phone,
            preferred_channel: 'whatsapp',
            whatsapp_format: waResult.format
          }).eq('id', u.id);

          // Send immediate welcome message in their preferred format
          const welcomeMsg = `Hi ${u.name||'there'}! Aiveree here. Your workspace is ready and my team is already working on your goal. I'll keep you updated here.`;
          await apiFetch("/.netlify/functions/whatsapp", { action: "send", user_id: u.id, message: welcomeMsg, message_type: "welcome" }).catch(()=>{});
        }

      } catch(err) {
        console.error("Post-auth setup error:", err);
        // Non-blocking — dashboard still shows
      }
    }, 100);
  };

  const handleNewProject=()=>{setSelectedDomain(null);setInitialIdea(null);setScreen("onboarding");};
  const handleSelectProject=p=>{
    const pi={...intel,goal:p.goal,domain_id:p.domain_id};
    setIntel(pi);setScreen("dashboard");
  };

  return(
    <div style={{minHeight:"100vh",background:"#fdfdfd",color:"#000",fontFamily:"Inter,sans-serif"}}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&display=swap');
        *{box-sizing:border-box;margin:0;padding:0;}
        ::-webkit-scrollbar{width:3px;}::-webkit-scrollbar-track{background:transparent;}::-webkit-scrollbar-thumb{background:#e0e0e0;border-radius:3px;}
        @keyframes pulse{0%,100%{opacity:.3;transform:scale(.8)}50%{opacity:1;transform:scale(1)}}
        @keyframes fadeIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}}
        @keyframes marquee{0%{transform:translateX(0)}100%{transform:translateX(-50%)}}
        @keyframes ping{0%{transform:scale(1);opacity:.6}100%{transform:scale(1.5);opacity:0}}
        @keyframes voiceBar{0%{transform:scaleY(0.4)}100%{transform:scaleY(1.4)}}
        input::placeholder,textarea::placeholder{color:#ccc;}
        button{font-family:Inter,sans-serif;}
      `}</style>

      {/* HEADER */}
      {screen!=="auth"&&screen!=="home"&&(
        <header style={{background:"rgba(253,253,253,0.95)",borderBottom:"1px solid #efefef",position:"sticky",top:0,zIndex:50,backdropFilter:"blur(20px)"}}>
          <div style={{display:"flex",alignItems:"center",height:54,padding:`0 ${mobile?14:36}px`,maxWidth:1200,margin:"0 auto"}}>
            <div onClick={()=>setScreen("home")} style={{display:"flex",alignItems:"center",gap:7,cursor:"pointer",flexShrink:0}}>
              <div style={{width:28,height:28,borderRadius:7,background:"linear-gradient(135deg,#5b21b6,#a78bfa)",display:"flex",alignItems:"center",justifyContent:"center",fontWeight:600,fontSize:11,color:"#fff",fontFamily:"Inter,sans-serif"}}>Ai</div>
              {!mobile&&<span style={{fontFamily:"Inter,sans-serif",fontSize:15,fontWeight:500,letterSpacing:-0.2,color:"#000"}}>Aiveree</span>}
            </div>
            {!mobile&&intel?.onboarding_complete&&user&&(
              <nav style={{flex:1,display:"flex",alignItems:"center",marginLeft:28}}>
                <button onClick={()=>setScreen("dashboard")} style={{background:"none",border:"none",color:screen==="dashboard"?"#000":"#999",fontSize:13,fontWeight:screen==="dashboard"?500:300,cursor:"pointer",padding:"5px 10px",fontFamily:"Inter,sans-serif"}}>Dashboard</button>
                <button onClick={()=>setScreen("projects")} style={{background:"none",border:"none",color:screen==="projects"?"#000":"#999",fontSize:13,fontWeight:screen==="projects"?500:300,cursor:"pointer",padding:"5px 10px",fontFamily:"Inter,sans-serif"}}>Workspaces</button>
                <button onClick={()=>setScreen("build")} style={{background:"none",border:"none",color:screen==="build"?"#000":"#999",fontSize:13,fontWeight:screen==="build"?500:300,cursor:"pointer",padding:"5px 10px",fontFamily:"Inter,sans-serif"}}>Build</button>
                <button onClick={()=>setScreen("act")} style={{background:"none",border:"none",color:screen==="act"?"#000":"#999",fontSize:13,fontWeight:screen==="act"?500:300,cursor:"pointer",padding:"5px 10px",fontFamily:"Inter,sans-serif"}}>Act</button>
                <button onClick={()=>setScreen("club")} style={{background:"none",border:"none",color:screen==="club"?"#000":"#999",fontSize:13,fontWeight:screen==="club"?500:300,cursor:"pointer",padding:"5px 10px",fontFamily:"Inter,sans-serif"}}>Club</button>
                <button onClick={()=>setScreen("memory")} style={{background:"none",border:"none",color:screen==="memory"?"#000":"#999",fontSize:13,fontWeight:screen==="memory"?500:300,cursor:"pointer",padding:"5px 10px",fontFamily:"Inter,sans-serif"}}>Memory</button>
              </nav>
            )}
            <div style={{display:"flex",alignItems:"center",gap:7,marginLeft:"auto",flexShrink:0}}>
              {user?(
                <button onClick={handleNewProject} style={{background:"#000",border:"none",borderRadius:9999,padding:"6px 14px",fontSize:12,color:"#fff",fontWeight:500,cursor:"pointer",fontFamily:"Inter,sans-serif"}}>+ New workspace</button>
              ):(
                <>
                  <button onClick={()=>setScreen("auth")} style={{background:"transparent",border:"1px solid #e0e0e0",borderRadius:9999,padding:"6px 16px",fontSize:13,color:"#555",fontWeight:300,cursor:"pointer",fontFamily:"Inter,sans-serif"}}>Log in</button>
                  <button onClick={()=>startOnboarding(null)} style={{background:"#000",border:"none",borderRadius:9999,padding:"6px 18px",fontSize:13,color:"#fff",fontWeight:500,cursor:"pointer",fontFamily:"Inter,sans-serif"}}>Get started</button>
                </>
              )}
            </div>
          </div>
        </header>
      )}

      {screen==="home"&&<Homepage onStart={startOnboarding} mobile={mobile}/>}
      {screen==="onboarding"&&<Onboarding selectedDomain={selectedDomain} initialIdea={initialIdea} onComplete={handleOnboardingComplete} mobile={mobile}/>}
      {screen==="auth"&&<AuthScreen onAuth={handleAuth} prefilledIntel={pendingIntel||intel} mobile={mobile}/>}
      {screen==="dashboard"&&intel&&user&&<CommandCentre key={intel?.goal||"ws"} intel={intel} user={user} mobile={mobile} onNewProject={handleNewProject} credits={credits} onCreditUsed={nc=>setCredits(nc)} onAct={t=>{setActPrefill(t);setScreen("act");}}/>}
      {screen==="projects"&&<Projects projects={projects} onSelectProject={handleSelectProject} onNewProject={handleNewProject} mobile={mobile}/>}
      {screen==="build"&&user&&<BuildStudio user={user} credits={credits} onCreditUsed={nc=>setCredits(nc)} mobile={mobile}/>}
      {screen==="act"&&user&&<AgentConsole user={user} credits={credits} onCreditUsed={nc=>setCredits(nc)} mobile={mobile} prefill={actPrefill} onPrefillUsed={()=>setActPrefill("")}/>}
      {screen==="club"&&user&&<Community user={user} mobile={mobile} onExit={()=>setScreen("dashboard")}/>}
      {screen==="memory"&&user&&<MemoryCentre mobile={mobile}/>}
    </div>
  );
}
