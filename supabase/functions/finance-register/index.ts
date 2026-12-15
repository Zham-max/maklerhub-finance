// finance-register: TEST ONLY. Deploy in the Frankfurt MAKLER HUB FINANCE project.
// This public endpoint authorizes registration by a one-time invitation, not a JWT.
// Dashboard Details: turn OFF legacy "Verify JWT"; keep ordinary Auth signups disabled.
// SUPABASE_SECRET_KEYS / SUPABASE_SERVICE_ROLE_KEY are provided by the runtime. Never put them in HTML.
import { createClient } from "npm:@supabase/supabase-js@2.120.0";

const ORIGIN = "https://finance.maklerhub.ru";
const TOKEN = /^[a-f0-9]{64}$/;
const EMAIL = /^[a-z0-9][a-z0-9._+-]{0,63}@maklerhub[.]example$/;
const cors = {
  "Access-Control-Allow-Origin": ORIGIN,
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, apikey",
  "Vary": "Origin",
  "Cache-Control": "no-store",
};
const reply = (status: number, payload: unknown) =>
  Response.json(payload,{status,headers:cors});

Deno.serve(async (req) => {
  // CORS is only an extra browser restriction; authorization is the invitation token.
  if (req.headers.get("Origin") && req.headers.get("Origin") !== ORIGIN) {
    return reply(403,{code:"origin"});
  }
  if (req.method === "OPTIONS") return new Response(null,{status:204,headers:cors});
  const url = Deno.env.get("SUPABASE_URL");
  let key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  try {
    const secrets = Deno.env.get("SUPABASE_SECRET_KEYS");
    if(secrets) key = JSON.parse(secrets).default || key;
  } catch { /* Fall back to legacy runtime-injected key during migration. */ }
  if (!url || !key) return reply(503,{code:"not_configured"});
  if (req.method === "GET") return reply(200,{ready:true});
  if (req.method !== "POST") return reply(405,{code:"method"});
  try {
    // Read a bounded body and never log it, the URL fragment, or the password.
    const length = Number(req.headers.get("content-length") || 0);
    if (length > 4096 || !req.body) return reply(413,{code:"body"});
    const reader = req.body.getReader();
    let count = 0;
    const chunks: Uint8Array[] = [];
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      count += result.value.byteLength;
      if (count > 4096) { await reader.cancel(); return reply(413,{code:"body"}); }
      chunks.push(result.value);
    }
    const bytes = new Uint8Array(count);
    let offset=0;
    for (const chunk of chunks) { bytes.set(chunk,offset);offset+=chunk.length; }
    let input;
    try { input=JSON.parse(new TextDecoder().decode(bytes)); } catch {return reply(400,{code:"invalid"});}
    if (!input || typeof input !== "object") return reply(400,{code:"invalid"});
    const token=typeof input.token==="string"?input.token:"";
    const email=typeof input.email==="string"?input.email.trim().toLowerCase():"";
    const password=typeof input.password==="string"?input.password:"";
    if (!TOKEN.test(token)||!EMAIL.test(email)||password.length<12||password.length>72||
        new TextEncoder().encode(password).length>72||!password.trim()) {
      return reply(400,{code:"invalid"});
    }

    const admin=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
    const claim=await admin.rpc("finance_team_claim",{p_token:token,p_email:email});
    if(claim.error) return reply(503,{code:"server"});
    const reservation=claim.data;
    if(!reservation?.id||!reservation?.claim_id) {
      const status=await admin.rpc("finance_team_registration_status",{p_token:token,p_email:email});
      if(status.error)return reply(503,{code:"server"});
      if(status.data==="completed")return reply(200,{ok:true,already:true});
      if(status.data==="processing")return reply(409,{code:"processing"});
      if(status.data==="pending")return reply(503,{code:"uncertain"});
      return reply(400,{code:"invite_invalid"});
    }
    const args={p_id:reservation.id,p_claim_id:reservation.claim_id};
    const release=async()=>await admin.rpc("finance_team_release",args);
    // Never accept client-supplied role; the invitation's database row provides it.
    // The fake email is confirmed only for this Frankfurt test environment.
    const created=await admin.auth.admin.createUser({email:reservation.email,password,email_confirm:true});
    if(created.error||!created.data?.user?.id){
      // A transport failure may have created the user. Releasing cannot grant membership;
      // an existing/orphaned user must be reviewed in the dashboard before reissuing.
      await release().catch(()=>{});
      return reply(409,{code:"create_failed"});
    }
    const userId=created.data.user.id;
    const finish=()=>admin.rpc("finance_team_finish",{...args,p_user_id:userId});
    let completed=await finish();
    if(completed.error) completed=await finish();
    if(completed.error){
      // The result may have committed already. Do not delete a possibly valid user.
      return reply(503,{code:"uncertain"});
    }
    if(completed.data!==true){
      // Confirmed unsuccessful transaction: this request created the user, but no membership.
      // Best-effort cleanup; an orphan can never read finance data.
      await admin.auth.admin.deleteUser(userId).catch(()=>{});
      await release().catch(()=>{});
      return reply(400,{code:"invite_invalid"});
    }
    return reply(200,{ok:true});
  } catch {
    // No credential, token, or personal information in logs/responses.
    return reply(503,{code:"uncertain"});
  }
});
