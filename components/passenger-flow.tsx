"use client";
/* eslint-disable @next/next/no-img-element -- object URLs are local previews and cannot use the image optimizer */

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import { ApiError, apiRequest, errorMessage, errorPresentation, isRetryable, type ApiErrorPresentation, type NormalizedFieldError } from "@/lib/api";
import { feedbackCopy } from "@/lib/feedback-copy";
import { feedbackLanguages, localizedFeedback } from "@/lib/feedback-language";
import type { FeedbackLanguage, AnswerValue, FeedbackAnswer, PassengerContext, PassengerFeedbackStart, PassengerQuestion, QuestionnairePurpose, SubmissionReceipt, SubmitFeedbackRequest } from "@/lib/contracts";
import { clearHandoff, getHandoff } from "@/lib/handoff";
import { enqueue } from "@/lib/offline-queue";
import { formatTripRange } from "@/lib/status";
import { passengerTokenFromSearch } from "@/lib/feedback-link";
import { formatPhotoSize, omitPhotoForOffline, PHOTO_ACCEPT, photoErrorMessage, uploadPassengerPhoto, validatePhotoFile, type CompletedPhotoResponse } from "@/lib/photo-upload";
import { ErrorAlert, FormErrorSummary } from "./ui";
import { FeedbackIcon } from "./feedback-icon";
import "./passenger-flow.css";
import { useFeedbackMetrics } from "@/lib/ux-metrics";
import { PhoneInput } from "./phone-input";
import { FeedbackBrandingHeader } from "./feedback-branding-header";
import { PassengerDraft, readPassengerContext } from "@/lib/group-feedback";
import { passengerDetailsErrors, passengerRespondent, type PassengerDetails } from "@/lib/passenger-details";

type Details=PassengerDetails;
type Stage="loading"|"details"|"questions"|"review"|"submitting"|"complete"|"problem";
type ProblemKind="expired"|"unavailable"|"missing"|"generic";
type ScopedPassengerQuestion=PassengerQuestion&{sectionTitle:string;purpose:QuestionnairePurpose};
type PhotoState=
  |{kind:"empty"}
  |{kind:"selected";file:File;previewUrl:string}
  |{kind:"creating-intent";file:File;previewUrl:string}
  |{kind:"uploading";file:File;previewUrl:string;photoId:string}
  |{kind:"processing";file:File;previewUrl:string;photoId:string}
  |{kind:"ready";file:File;previewUrl:string;photoId:string}
  |{kind:"error";file?:File;previewUrl?:string;photoId?:string;message:string;retry:"upload"|"submit"};
const emptyDetails:Details={name:"",phone:"",email:"",consent:false};

type Copy = typeof feedbackCopy.en;

function answerLabel(question:PassengerQuestion, value:AnswerValue|undefined, copy:Copy) {
  if (value === undefined) return copy.unanswered;
  const label = (key:string) => question.options.find(o => o.valueKey === key)?.label;
  if (Array.isArray(value)) return value.map(key => label(key) ?? key).join(", ");
  if (question.questionType === "YES_NO") return value ? label("yes") ?? copy.yes : label("no") ?? copy.no;
  if (typeof value === "string" && question.options.length) return label(value) ?? value;
  return String(value);
}

function ReviewAnswer({ question, value, copy }: { question: PassengerQuestion; value: AnswerValue | undefined; copy: Copy }) {
  const min = question.scoreMin ?? 1;
  const max = question.scoreMax ?? 5;
  if (question.questionType !== "STAR_RATING" || typeof value !== "number" || value < min || value > max) {
    return <strong>{answerLabel(question, value, copy)}</strong>;
  }
  return <strong className="review-rating">
    <span aria-hidden="true">{"★".repeat(value - min + 1)}{"☆".repeat(max - value)}</span>
    <span className="review-score">{answerLabel(question, value, copy)}</span>
  </strong>;
}

function ratingLabel(copy:Copy, value:number, max:number) {
  return copy.rating.replace("{value}",String(value)).replace("{max}",String(max));
}

function passengerError(error:ApiErrorPresentation, copy:Copy) {
  switch (error.code) {
    case "RESPONDENT_FEEDBACK_ALREADY_SUBMITTED": return copy.duplicate;
    case "RESPONDENT_PHONE_INVALID": return copy.phoneInvalid;
    case "CLIENT_SUBMISSION_ID_CONFLICT": return copy.conflict;
    case "FEEDBACK_HANDOFF_INVALID": return copy.expired;
    case "FEEDBACK_HANDOFF_UNAVAILABLE":
    case "ENGAGEMENT_FEEDBACK_ALREADY_SUBMITTED": return copy.unavailable;
    case "RATE_LIMIT_EXCEEDED": return copy.rateLimited;
    case "FEEDBACK_ANSWERS_INVALID": return copy.check;
    default: return error.retryable ? copy.network : copy.error;
  }
}

function isAnswered(question:PassengerQuestion,value:AnswerValue|undefined){if(value===undefined||value===null)return false;if(typeof value==="string")return value.trim().length>0;if(Array.isArray(value))return value.length>0;return true}

function QuestionControl({question,value,onChange,error,copy}:{copy:Copy;question:PassengerQuestion;value:AnswerValue|undefined;onChange:(v:AnswerValue)=>void;error?:string}){
  const id=`question-${question.id}`;
  if (question.questionType === "STAR_RATING") {
    const min = question.scoreMin ?? 1;
    const max = question.scoreMax ?? 5;
    const scores = Array.from({length:max-min+1}, (_,index) => min+index);
    return <fieldset className="question" id={id} tabIndex={-1} aria-invalid={!!error}
      aria-describedby={error ? `${id}-error` : undefined}>
      <legend><h2>{question.prompt} {question.isRequired&&<span aria-label={copy.required}>*</span>}</h2></legend>
      <div className="rating">
        {scores.map(score => <button key={score} type="button" aria-pressed={value===score}
          data-highlighted={typeof value==="number"&&score<=value}
          aria-label={ratingLabel(copy,score,max)} onClick={()=>onChange(score)}
          onKeyDown={event => {
            const direction = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1
              : event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : 0;
            if (!direction && event.key !== "Home" && event.key !== "End") return;
            event.preventDefault();
            const next = event.key === "Home" ? min : event.key === "End" ? max
              : Math.max(min, Math.min(max, score + direction));
            event.currentTarget.parentElement?.querySelectorAll("button")[next-min]?.focus();
          }}>
          <span aria-hidden="true">★</span>
        </button>)}
      </div>
      <p className="rating-caption" role="status">{typeof value === "number" ? ratingLabel(copy,value,max) : copy.chooseRating.replace("{min}",String(min)).replace("{max}",String(max))}</p>
      {error&&<div className="alert" id={`${id}-error`}>{error}</div>}
    </fieldset>
  }
  if(question.questionType==="TEXT")return <div className="question"><label htmlFor={id}><h2>{question.prompt} {question.isRequired&&<span aria-label={copy.required}>*</span>}</h2></label><textarea className="textarea" id={id} aria-required={question.isRequired} value={typeof value==="string"?value:""} onChange={e=>onChange(e.target.value)} aria-invalid={!!error} aria-describedby={error?`${id}-error`:undefined}/>{error&&<div className="alert" id={`${id}-error`}>{error}</div>}</div>;
  if(question.questionType==="YES_NO")return <fieldset className="question" id={id} tabIndex={-1} aria-invalid={!!error} aria-describedby={error?`${id}-error`:undefined}><legend><h2>{question.prompt} {question.isRequired&&<span aria-label={copy.required}>*</span>}</h2></legend><div className="choice-grid">{[true,false].map(option=><label className="choice" key={String(option)}><input type="radio" required={question.isRequired} name={id} checked={value===option} onChange={()=>onChange(option)}/><span>{answerLabel(question,option,copy)}</span></label>)}</div>{error&&<div className="alert" id={`${id}-error`} role="alert">{error}</div>}</fieldset>;
  const multiple=question.questionType==="MULTIPLE_CHOICE";return <fieldset className="question" id={id} tabIndex={-1} aria-invalid={!!error} aria-describedby={error?`${id}-error`:undefined}><legend><h2>{question.prompt} {question.isRequired&&<span aria-label={copy.required}>*</span>}</h2></legend><div className="choice-grid">{question.options.map(option=>{const checked=multiple?Array.isArray(value)&&value.includes(option.valueKey):value===option.valueKey;return <label className="choice" key={option.valueKey}><input type={multiple?"checkbox":"radio"} required={!multiple&&question.isRequired} name={id} checked={checked} onChange={()=>{if(multiple){const current=Array.isArray(value)?value:[];onChange(checked?current.filter(k=>k!==option.valueKey):[...current,option.valueKey])}else onChange(option.valueKey)}}/><span>{question.questionType==="EMOJI_RATING"&&<span aria-hidden="true">{["○","◔","◑","◕","●"][question.options.indexOf(option)]||"●"} </span>}{option.label}</span></label>})}</div>{error&&<div className="alert" id={`${id}-error`} role="alert">{error}</div>}</fieldset>;
}

export function PassengerFlow(){
  const router=useRouter();
  const screenRef=useRef<HTMLDivElement>(null);
  const [language,setLanguage]=useState<FeedbackLanguage>("en");
  const copy=feedbackCopy[language];
  const [stage,setStage]=useState<Stage>("loading");
  const [context,setContext]=useState<PassengerContext|null>(null);
  const [branding,setBranding]=useState<PassengerContext["feedbackBranding"]>();
  const [details,setDetails]=useState<Details>(emptyDetails);
  const [answers,setAnswers]=useState<Record<string,AnswerValue>>({});
  const [questionIndex,setQuestionIndex]=useState(0);
  const [editing,setEditing]=useState<{id:string;original:AnswerValue | undefined} | null>(null);
  const editButton = useRef<HTMLButtonElement | null>(null);
  const returnToEdit = useRef(false);

  const [error,setError]=useState<ApiErrorPresentation|null>(null);
  const [problemKind,setProblemKind]=useState<ProblemKind>("generic");
  const [fieldErrors,setFieldErrors]=useState<Record<string,string>>({});
  const [backendSummary,setBackendSummary]=useState<NormalizedFieldError[]>([]);
  const [startingQuestions,setStartingQuestions]=useState(false);
  const [feedbackStarted,setFeedbackStarted]=useState(false);
  const [photo,setPhoto]=useState<PhotoState>({kind:"empty"});
  const photoGeneration=useRef(0);
  const photoAbort=useRef<AbortController|null>(null);
  const libraryInput=useRef<HTMLInputElement|null>(null);
  const submissionId=useRef<string|null>(null);
  const draft=useRef<PassengerDraft|null>(null);
  const [retryLocked,setRetryLocked]=useState(false);
  const [savedOnDevice,setSavedOnDevice]=useState<"saved"|"without-photo"|null>(null);
  const submissionInFlight=useRef(false);
  useFeedbackMetrics(stage, photo.kind, Boolean(savedOnDevice));
  const [access]=useState(()=>{if(typeof window==="undefined")return null;const linkToken=passengerTokenFromSearch(window.location.search);if(linkToken)return{token:linkToken,sharedLink:true};const handoff=getHandoff();return handoff?{token:handoff.token,sharedLink:false}:null});
  const token=access?.token??null,sharedLink=access?.sharedLink??false;
  const questionnaire = useMemo(() => context ? localizedFeedback(context, language) : null, [context, language]);
  const questions = useMemo<ScopedPassengerQuestion[]>(() => {
    if (!questionnaire) return [];
    return questionnaire.sections.flatMap(section => section.questions.map(question => ({
      ...question, sectionTitle: section.title, purpose: section.purpose,
    })));
  }, [questionnaire]);
  const totalSteps=questions.length+2;
  const currentStep=stage==="details"?1:stage==="questions"?questionIndex+2:totalSteps;
  const previewUrl="previewUrl" in photo?photo.previewUrl:undefined;

  function revealAndFocus(target:HTMLElement|null|undefined){
    if(!target)return;
    for(let parent=target.parentElement;parent;parent=parent.parentElement){
      if(parent instanceof HTMLDetailsElement)parent.open=true;
    }
    if(!target.matches("input, textarea, select, button, a, [tabindex]"))target.tabIndex=-1;
    target.focus({preventScroll:true});
    target.scrollIntoView({block:"center",behavior:"instant"});
  }
  useEffect(()=>{
    if(stage==="loading")return;
    const screen=screenRef.current;
    const invalid=Object.keys(fieldErrors).length ? screen?.querySelector<HTMLElement>('[aria-invalid="true"]') : null;
    const alert=error ? screen?.querySelector<HTMLElement>('[data-feedback-error], #passenger-error-summary') : null;
    const returnTarget = stage === "review" && returnToEdit.current ? editButton.current : null;
    returnToEdit.current = false;
    if (stage === "details" && !feedbackStarted && !invalid && !alert) return;
    revealAndFocus(invalid||alert||returnTarget||screen?.querySelector<HTMLElement>("h1, h2"));
  },[stage,questionIndex,fieldErrors,error,feedbackStarted]);
  useEffect(()=>{
    if(photo.kind==="error")revealAndFocus(screenRef.current?.querySelector<HTMLElement>(".photo-error"));
  },[photo]);

  const loadContext=useCallback(async()=>{if(!token){setProblemKind("missing");setError({message:"This feedback link is missing its access token. Ask the driver for the complete link."});setStage("problem");return}setStage("loading");setError(null);try{const response=await apiRequest<{data:PassengerContext}>("/api/v1/passenger/feedback/context",{passengerToken:token});setContext(readPassengerContext(response.data));setBranding(response.data.feedbackBranding);setProblemKind("generic");setStage("details")}catch(cause){const kind:ProblemKind=cause instanceof ApiError&&cause.code==="FEEDBACK_HANDOFF_INVALID"?"expired":cause instanceof ApiError&&(cause.status===404||cause.code==="FEEDBACK_HANDOFF_UNAVAILABLE")?"unavailable":"generic";setProblemKind(kind);setError({...errorPresentation(cause),message:cause instanceof ApiError&&cause.status===404?feedbackCopy.en.unavailable:errorMessage(cause)});setStage("problem")}},[token]);
  useEffect(()=>{queueMicrotask(()=>void loadContext())},[loadContext]);
  useEffect(()=>{const warn=(event:BeforeUnloadEvent)=>{if(draft.current||["details","questions","review","submitting"].includes(stage)){event.preventDefault();event.returnValue=""}};window.addEventListener("beforeunload",warn);return()=>window.removeEventListener("beforeunload",warn)},[stage]);
  useEffect(()=>()=>{if(previewUrl)URL.revokeObjectURL(previewUrl)},[previewUrl]);
  useEffect(()=>()=>photoAbort.current?.abort(),[]);

  const progress=Math.min(100,Math.round(currentStep/Math.max(totalSteps,1)*100));
  function validateDetails(){const errors=passengerDetailsErrors(details);setFieldErrors(errors);return Object.keys(errors).length===0}
  async function nextFromDetails(){if(!validateDetails()||!token)return;setFieldErrors({});setBackendSummary([]);setError(null);if(feedbackStarted){setQuestionIndex(Math.max(0,questions.length-1));setStage(questions.length?"questions":"review");return}setStartingQuestions(true);try{await apiRequest<{data:PassengerFeedbackStart}>("/api/v1/passenger/feedback/start",{method:"POST",passengerToken:token});setFeedbackStarted(true);setStage(questions.length?"questions":"review")}catch(cause){setError({...errorPresentation(cause),message:cause instanceof ApiError&&cause.status===404?feedbackCopy.en.unavailable:errorMessage(cause)});if(cause instanceof ApiError&&cause.code==="FEEDBACK_HANDOFF_INVALID"){setProblemKind("expired");setStage("problem")}else if(cause instanceof ApiError&&(cause.status===404||cause.code==="FEEDBACK_HANDOFF_UNAVAILABLE"||cause.code==="ENGAGEMENT_FEEDBACK_ALREADY_SUBMITTED")){setProblemKind("unavailable");setStage("problem")}}finally{setStartingQuestions(false)}}
  function editAnswer(index:number) {
    const question = questions[index];
    setEditing({id: question.id, original: answers[question.id]});
    setQuestionIndex(index);
    setFieldErrors({});
    setBackendSummary([]);
    setError(null);
    setStage("questions");
  }
  function finishEdit(cancel:boolean) {
    if (!editing) return;
    if (cancel) {
      const restored = {...answers};
      if (editing.original === undefined) delete restored[editing.id];
      else restored[editing.id] = editing.original;
      setAnswers(restored);
    }
    returnToEdit.current = true;
    setEditing(null);
    setStage("review");
  }
  function nextQuestion(){
    const question = questions[questionIndex];
    if (question?.isRequired && !isAnswered(question, answers[question.id])) {
      setFieldErrors({[question.id]:"Choose or enter an answer before continuing."});
      return;
    }
    setFieldErrors({});
    if (editing) finishEdit(false);
    else if (questionIndex < questions.length-1) setQuestionIndex(i=>i+1);
    else setStage("review");
  }
  function previousQuestion(){setFieldErrors({});if(questionIndex>0)setQuestionIndex(i=>i-1);else setStage("details")}
  const builtAnswers=useMemo<FeedbackAnswer[]>(()=>questions.filter(q=>isAnswered(q,answers[q.id])).map(q=>({questionId:q.id,value:answers[q.id]})),[answers,questions]);

  function terminalPhotoError(cause:unknown){if(cause instanceof ApiError&&cause.code==="FEEDBACK_HANDOFF_INVALID"){setProblemKind("expired");setError(errorPresentation(cause));setStage("problem");return true}if(cause instanceof ApiError&&(cause.status===404||cause.code==="FEEDBACK_HANDOFF_UNAVAILABLE")){setProblemKind("unavailable");setError(errorPresentation(cause));setStage("problem");return true}return false}
  function cancelPhotoOperation(){photoGeneration.current+=1;photoAbort.current?.abort();photoAbort.current=null}
  function choosePhoto(event:ChangeEvent<HTMLInputElement>){const file=event.target.files?.[0];event.target.value="";if(!file)return;cancelPhotoOperation();const validation=validatePhotoFile(file);if(validation){setPhoto({kind:"error",file,message:validation.message,retry:"upload"});return}setPhoto({kind:"selected",file,previewUrl:URL.createObjectURL(file)})}
  function removePhoto(){cancelPhotoOperation();setPhoto({kind:"empty"})}
  async function uploadPhoto(){if(!token)return;const file="file" in photo?photo.file:undefined,existingPreview="previewUrl" in photo?photo.previewUrl:undefined;if(!file)return;if(!navigator.onLine){setPhoto({kind:"error",file,previewUrl:existingPreview,message:"Photo upload needs an internet connection. Try again when connected, or continue without the photo.",retry:"upload"});return}cancelPhotoOperation();const generation=photoGeneration.current;const controller=new AbortController();photoAbort.current=controller;const preview=existingPreview??URL.createObjectURL(file);setPhoto({kind:"creating-intent",file,previewUrl:preview});try{const completed=await uploadPassengerPhoto(file,token,{signal:controller.signal,onIntent:intent=>{if(generation===photoGeneration.current)setPhoto({kind:"uploading",file,previewUrl:preview,photoId:intent.id})},onUploaded:photoId=>{if(generation===photoGeneration.current)setPhoto({kind:"processing",file,previewUrl:preview,photoId})}});if(generation!==photoGeneration.current)return;setPhoto({kind:"ready",file,previewUrl:preview,photoId:completed.data.id})}catch(cause){if(generation!==photoGeneration.current||controller.signal.aborted)return;if(terminalPhotoError(cause))return;setPhoto({kind:"error",file,previewUrl:preview,message:photoErrorMessage(cause),retry:"upload"})}finally{if(generation===photoGeneration.current)photoAbort.current=null}}

  function makeEnvelope(photoId?:string):SubmitFeedbackRequest {
    if (!context) throw new Error("Feedback context is unavailable.");
    draft.current??=new PassengerDraft();
    submissionId.current = draft.current.id;
    const now = new Date().toISOString();
    return draft.current.prepare({
      questionnaireSnapshot: context.questionnaire,
      ...(language !== "en" && context.questionTranslations ? {language} : {}),
      respondent: passengerRespondent(details, now),
      answers: builtAnswers,
      submittedAt: now,
      submissionMode: "ONLINE",
      ...(photoId?{photoId}:{}),
    });
  }
  async function completeOnce(photoId:string){if(!token)return;await apiRequest<CompletedPhotoResponse>(`/api/v1/passenger/feedback/photo-uploads/${encodeURIComponent(photoId)}/complete`,{method:"POST",passengerToken:token,timeoutMs:30000})}
  async function sendOnline(envelope:SubmitFeedbackRequest){if(!token)return;try{await apiRequest<{data:SubmissionReceipt}>("/api/v1/passenger/feedback/submissions",{method:"POST",passengerToken:token,body:JSON.stringify(envelope),timeoutMs:15000})}catch(cause){if(cause instanceof ApiError&&cause.code==="PHOTO_NOT_READY"&&envelope.photoId){await completeOnce(envelope.photoId);await apiRequest<{data:SubmissionReceipt}>("/api/v1/passenger/feedback/submissions",{method:"POST",passengerToken:token,body:JSON.stringify(envelope),timeoutMs:15000});return}throw cause}}
  function showSubmissionFieldErrors(cause:ApiError,envelope:SubmitFeedbackRequest){if(!cause.fieldErrors.length)return false;const next:Record<string,string>={};let firstDetail:string|undefined;let firstQuestion=-1;for(const issue of cause.fieldErrors){const detail=issue.field.match(/^respondent\.(name|phone|email|consentAccepted)$/)?.[1];if(detail){const key=detail==="consentAccepted"?"consent":detail;next[key]=issue.message;firstDetail??=key;continue}const answerIndex=Number(issue.field.match(/^answers\.(\d+)(?:\.|$)/)?.[1]);if(Number.isInteger(answerIndex)&&envelope.answers[answerIndex]){const questionId=envelope.answers[answerIndex].questionId;next[questionId]=issue.message;const index=questions.findIndex(question=>question.id===questionId);if(firstQuestion<0)firstQuestion=index}}setFieldErrors(next);setBackendSummary(cause.fieldErrors);if(firstDetail){setStage("details");}else if(firstQuestion>=0){setQuestionIndex(firstQuestion);setStage("questions");}else setStage("review");return true}
  async function submit(photoId?:string) {
    if (!context || !token || submissionInFlight.current) return;
    const detailErrors = passengerDetailsErrors(details);
    if (Object.keys(detailErrors).length) {
      setFieldErrors(detailErrors);
      setStage("details");
      return;
    }
    const index = questions.findIndex(q => q.isRequired && !isAnswered(q, answers[q.id]));
    if (index >= 0) {
      setFieldErrors({[questions[index].id]:"Choose or enter an answer before continuing."});
      setStage("questions");
      setQuestionIndex(index);
      return;
    }
    submissionInFlight.current = true;
    cancelPhotoOperation();
    setStage("submitting");
    setError(null);
    setBackendSummary([]);
    const envelope = makeEnvelope(photoId);
    const queued = context.allowMultipleSubmissions ? envelope : omitPhotoForOffline(envelope);
    try {
      try {
        if (!navigator.onLine) throw new ApiError(0,"NETWORK_UNAVAILABLE","The service could not be reached.",undefined,undefined,"transport");
        await sendOnline(envelope);
      } catch (cause) {
        if (sharedLink || !isRetryable(cause)) throw cause;
        await enqueue(token, queued);
        setSavedOnDevice(envelope.photoId && !queued.photoId ? "without-photo" : "saved");
      }
      setDetails(emptyDetails);
      setAnswers({});
      if (!context.allowMultipleSubmissions) setContext(null);
      setPhoto({kind:"empty"});
      submissionId.current = null;
      draft.current = null;
      setRetryLocked(false);
      if (!context.allowMultipleSubmissions) {
        clearHandoff();
        const basePath=process.env.NEXT_PUBLIC_BASE_PATH??"";
        history.replaceState(null,"",`${basePath}/feedback/hand-back/`);
      }
      setStage("complete");
    } catch (cause) {
    if(cause instanceof ApiError && ["RESPONDENT_FEEDBACK_ALREADY_SUBMITTED","CLIENT_SUBMISSION_ID_CONFLICT","RESPONDENT_PHONE_INVALID"].includes(cause.code)) {
      setError(errorPresentation(cause));
      if(cause.code==="CLIENT_SUBMISSION_ID_CONFLICT") {setRetryLocked(true);setStage("review");return;}
      draft.current?.correctRejectedPayload();setRetryLocked(false);
      setFieldErrors({phone:cause.userMessage});setError(null);setStage("details");return;
    }
    if(isRetryable(cause)){setRetryLocked(true);setError(errorPresentation(cause));setStage("review");return;}
    if(cause instanceof ApiError&&cause.code==="ENGAGEMENT_FEEDBACK_ALREADY_SUBMITTED"){setProblemKind("unavailable");setError(errorPresentation(cause));setStage("problem");return}if(terminalPhotoError(cause))return;if(cause instanceof ApiError&&showSubmissionFieldErrors(cause,envelope)){draft.current?.correctRejectedPayload();setRetryLocked(false);setError(errorPresentation(cause));return}if(photoId){draft.current?.correctRejectedPayload();setPhoto(current=>({kind:"error",...("file" in current?{file:current.file}:{}),...(current.kind!=="empty"&&"previewUrl" in current?{previewUrl:current.previewUrl}:{}),photoId,message:photoErrorMessage(cause),retry:"submit"}));setStage("review");return}setError({...errorPresentation(cause),message:cause instanceof ApiError&&cause.status===404?feedbackCopy.en.unavailable:errorMessage(cause)});setStage("review")}finally{submissionInFlight.current=false}}
  function retryPhoto(){if(photo.kind!=="error")return;if(photo.retry==="submit"&&photo.photoId)void submit(photo.photoId);else void uploadPhoto()}
  function skipPhoto(){
    draft.current?.correctRejectedPayload();
    removePhoto();
    void submit();
  }

  const errorNotice=error && <div data-feedback-error tabIndex={-1}>
    {language==="en" ? <ErrorAlert message={error.message} requestId={error.requestId}/> :
      <div className="alert" role="alert">{problemKind==="missing" ? copy.missing : problemKind==="unavailable" ? copy.unavailable : passengerError(error,copy)}</div>}
  </div>;
  const languagePicker=<select className="select feedback-language" aria-label={copy.language} value={language}
    disabled={retryLocked || stage==="submitting"} onChange={event=>setLanguage(event.target.value as FeedbackLanguage)}>
    {Object.entries(feedbackLanguages).map(([code,name])=><option key={code} lang={code} value={code}>{name}</option>)}
  </select>;
  const header=<header className="passenger-head">
    <FeedbackBrandingHeader branding={branding} copy={copy}/>
    {stage==="loading" && <span className="secure-note" role="status">{copy.loading}</span>}
    {stage!=="loading" && stage!=="complete" && stage!=="problem" && <span className="secure-note">{copy.private}</span>}
    {languagePicker}
  </header>;
  if(stage==="loading")return <main className="passenger-page" lang={language}><div className="passenger-shell" ref={screenRef}>{header}<div className="skeleton" aria-hidden="true"/><div className="skeleton" aria-hidden="true"/></div></main>;
  if(stage==="complete")return <main className="passenger-page" lang={language}><div className="passenger-shell" ref={screenRef}>{header}<section className="completion">
      {savedOnDevice ? <>
        <h1>{copy.saved}</h1>
        <p>{copy.queued}</p>
        {savedOnDevice==="without-photo"&&<p role="alert">{copy.omitted}</p>}
      </> : <><div className="completion-mark" data-confirmed aria-hidden="true">✓</div><h1>{copy.thankYou}</h1><p>{copy.improve}</p></>}
      {context?.allowMultipleSubmissions&&sharedLink&&<button className="button" onClick={()=>{setLanguage("en");setDetails({...emptyDetails});setAnswers({});removePhoto();draft.current=new PassengerDraft();submissionId.current=draft.current.id;setQuestionIndex(0);setFeedbackStarted(false);setFieldErrors({});setError(null);void loadContext();}}>{copy.another}</button>}{!sharedLink&&<><div className="handback">{copy.handback}</div><button className="button button-secondary" onClick={()=>router.replace("/driver")}>{copy.unlock}</button></>}</section></div></main>;
  if(stage==="problem")return <main className="passenger-page" lang={language}><div className="passenger-shell" ref={screenRef}>{header}<section className="completion"><div className="completion-mark" aria-hidden="true">!</div><h1>{problemKind==="expired"?copy.expired:problemKind==="unavailable"?copy.unavailable:copy.problem}</h1>{errorNotice}<div className="passenger-problem-actions">{problemKind!=="missing"&&<button className="button" onClick={()=>void loadContext()}>{copy.retry}</button>}<button className="button button-secondary" onClick={()=>router.replace("/")}>{copy.close}</button></div></section></div></main>;
  const progressLabel = stage === "details" ? copy.details : stage === "questions"
    ? copy.question.replace("{current}", String(questionIndex + 1)).replace("{total}", String(questions.length))
    : copy.review;
  const stepLabel=copy.step.replace("{current}",String(currentStep)).replace("{total}",String(totalSteps));
  return <main className="passenger-page" lang={language}><div className="passenger-shell" ref={screenRef}>{header}<div className="progress-wrap" aria-label={stepLabel}><div className="progress-label"><span>{stepLabel}</span><span>{progressLabel}</span></div><div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={totalSteps} aria-valuenow={currentStep} aria-label={progressLabel}><span style={{width:`${progress}%`}}/></div></div>{backendSummary.length>0&&(language==="en" ? <FormErrorSummary errors={backendSummary} id="passenger-error-summary"/> : <div id="passenger-error-summary" className="alert" role="alert">{copy.check}</div>)}
    {stage==="details"&&context&&<><h1 className="passenger-title">{copy.journey}</h1>
    {questionnaire?.fallback&&<p className="passenger-copy">{copy.fallback}</p>}
    {context.allowMultipleSubmissions&&<p className="passenger-copy">{copy.group}</p>}{errorNotice}<details className="card trip-summary passenger-journey-details"><summary>{copy.journeyDetails} · {context.engagement.bookingReference}</summary><div className="trip-summary-grid"><span><small>{copy.booking}</small>{context.engagement.bookingReference}</span><span><small>{copy.driver}</small>{context.engagement.driver.displayName}</span><span><small>{copy.journeyGroup}</small>#{context.engagement.sequenceNumber}</span><span><small>{copy.trips}</small>{context.engagement.trips.length}</span></div><ol className="history-list">{[...context.engagement.trips].sort((a,b)=>a.scheduledAt.localeCompare(b.scheduledAt)).map(trip=><li key={trip.id}><strong>{trip.pickupLocation} → {trip.destination}</strong><small>{formatTripRange(trip.scheduledAt,trip.scheduledEndAt,context.completion.timezone,`${language}-IN`,copy.schedule)} · {trip.vehicle.displayName} · {trip.vehicle.registrationNumber}</small></li>)}</ol></details><section className="card passenger-card"><PhoneInput name="respondentPhone" label={copy.phone} copy={copy} value={details.phone} error={fieldErrors.phone && (language==="en" ? fieldErrors.phone : details.phone.trim() ? copy.phoneInvalid : copy.phoneMissing)} onValueChange={phone=>setDetails({...details,phone})}/>
      {([['name',copy.name,'text'],['email',copy.email,'email']] as const).map(([key,label,type])=><div className="field passenger-optional" key={key}><label htmlFor={key}>{label}</label><input className="input" id={key} type={type} maxLength={key==="name"?200:320} autoComplete={key} value={String(details[key])} onChange={e=>setDetails({...details,[key]:e.target.value})} aria-invalid={!!fieldErrors[key]} aria-describedby={fieldErrors[key]?`${key}-error`:undefined}/>{fieldErrors[key]&&<small id={`${key}-error`} style={{color:"var(--danger)"}}>{language==="en" ? fieldErrors[key] : key==="name" ? copy.nameInvalid : copy.emailInvalid}</small>}</div>)}
      <h2 className="section-title passenger-privacy">{copy.privacy}</h2><div className="consent-box" tabIndex={0} role="region" aria-label={copy.notice}>{questionnaire?.notice}</div><label className="check-row"><input id="consent" type="checkbox" required aria-invalid={!!fieldErrors.consent} aria-describedby={fieldErrors.consent?"consent-error":undefined} checked={details.consent} onChange={e=>setDetails({...details,consent:e.target.checked})}/><span>{copy.consent}</span></label>{fieldErrors.consent&&<div className="alert" id="consent-error" role="alert">{language==="en" ? fieldErrors.consent : copy.consentMissing}</div>}</section><div className="passenger-actions"><span/><button className="button" disabled={startingQuestions} onClick={()=>void nextFromDetails()}>{startingQuestions?copy.opening:copy.continue}</button></div></>}
    {stage==="questions"&&questions[questionIndex]&&<>
      <p className="eyebrow">{questions[questionIndex].sectionTitle}</p>
      <section className="card passenger-card">
        <QuestionControl copy={copy} question={questions[questionIndex]} value={answers[questions[questionIndex].id]}
          onChange={value=>setAnswers({...answers,[questions[questionIndex].id]:value})} error={fieldErrors[questions[questionIndex].id] && (language==="en" ? fieldErrors[questions[questionIndex].id] : copy.answerMissing)}/>
        {!questions[questionIndex].isRequired && <p className="passenger-copy">{copy.optional}</p>}
      </section>
      <div className="passenger-actions">
        <button className="button button-secondary" onClick={editing ? ()=>{setFieldErrors({});finishEdit(true)} : previousQuestion}>
          {editing ? copy.cancel : copy.previous}
        </button>
        <button className="button" onClick={nextQuestion}>
          {editing ? copy.save : questionIndex===questions.length-1?copy.reviewNext:copy.next}
        </button>
      </div>
    </>}
    {stage==="review"&&context&&<>
      <h1 className="passenger-title">{copy.reviewTitle}</h1>
      {!retryLocked && <p className="passenger-copy">{copy.editHint}</p>}
      {errorNotice}
      <div className="review-sections">
        {questionnaire?.sections.map(section=><section className="card passenger-card" key={section.purpose}>
          <h2 className="section-title">{section.title}</h2>
          <div className="review-list">
            {section.questions.map(q=><div className="review-row" key={q.id}>
              <small>{q.prompt}</small>
              <ReviewAnswer question={q} value={answers[q.id]} copy={copy}/>
              {!retryLocked&&<button className="button button-plain" aria-label={`${copy.edit} ${q.prompt}`}
                ref={questions[questionIndex]?.id===q.id ? editButton : undefined}
                onClick={()=>editAnswer(questions.findIndex(question=>question.id===q.id))}><FeedbackIcon name="edit"/>{copy.edit}</button>}
            </div>)}
          </div>
        </section>)}
      </div>
      {!retryLocked&&<details className="card passenger-card review-photo" open>
        <summary>{photo.kind==="ready"?copy.ready:copy.addPhoto}</summary>
        <div className="photo-card">
          <p className="passenger-copy">{copy.photoHint}</p>
      <div className="photo-input-actions"><label className="button button-secondary" htmlFor="camera-photo"><FeedbackIcon name="camera"/>{copy.takePhoto}<input className="sr-only" id="camera-photo" type="file" accept={PHOTO_ACCEPT} capture="environment" onChange={choosePhoto}/></label><label className="button button-secondary" htmlFor="library-photo"><FeedbackIcon name="gallery"/>{copy.library}<input ref={libraryInput} className="sr-only" id="library-photo" type="file" accept={PHOTO_ACCEPT} onChange={choosePhoto}/></label></div>
      {previewUrl&&<figure className="photo-preview"><img src={previewUrl} alt={copy.preview}/><figcaption>{"file" in photo&&photo.file?<><strong>{photo.file.name||copy.selected}</strong><span>{formatPhotoSize(photo.file.size)}</span></>:<span>{copy.selected}</span>}</figcaption></figure>}
      {photo.kind==="empty"&&<p className="photo-help">{copy.format}</p>}
      {photo.kind==="selected"&&<div className="photo-status" role="status">{copy.selectedHint}</div>}
      {photo.kind==="creating-intent"&&<div className="photo-status" role="status" aria-live="polite">{copy.preparing}</div>}
      {photo.kind==="uploading"&&<div className="photo-status" role="status" aria-live="polite">{copy.uploading}</div>}
      {photo.kind==="processing"&&<div className="photo-status" role="status" aria-live="polite"><strong>{copy.processing}</strong><span>{copy.processingHint}</span></div>}
      {photo.kind==="ready"&&<div className="photo-status photo-ready" role="status">{copy.photoReady}</div>}
      {photo.kind==="error"&&<div className="alert photo-error" role="alert" tabIndex={-1}><strong>{copy.photoError}</strong><div>{language==="en" ? photo.message : photo.message.startsWith("This photo is larger") ? copy.photoLarge : photo.retry==="upload" && photo.file && validatePhotoFile(photo.file) ? copy.photoInvalid : copy.photoFailed}</div></div>}
      <div className="photo-controls">{photo.kind!=="empty"&&<><button type="button" className="button button-secondary" disabled={["creating-intent","uploading","processing"].includes(photo.kind)} onClick={()=>libraryInput.current?.click()}>{copy.replace}</button><button type="button" className="button button-secondary" onClick={removePhoto}>{copy.remove}</button></>}{photo.kind==="selected"&&<button type="button" className="button" onClick={()=>void uploadPhoto()}>{copy.upload}</button>}{photo.kind==="error"&&<button type="button" className="button" onClick={retryPhoto}>{copy.retry}</button>}</div>
        </div>
      </details>}
      <div className="passenger-actions review-actions">
        {!retryLocked && <button className="button button-plain" onClick={()=>{
          setFieldErrors({});
          setBackendSummary([]);
          setError(null);
          setStage("details");
        }}>{copy.editDetails}</button>}
        {retryLocked ? <button className="button" disabled={error?.code==="CLIENT_SUBMISSION_ID_CONFLICT"} onClick={()=>void submit()}>{copy.retrySubmit}</button>
          : photo.kind==="ready" ? <button className="button" onClick={()=>void submit(photo.photoId)}>{copy.submitPhoto}</button>
          : photo.kind==="empty" ? <button className="button" onClick={()=>void submit()}>{copy.submit}</button>
          : <button className="button button-secondary" onClick={skipPhoto}>{copy.submitWithout}</button>}
      </div>
    </>}
    {stage==="submitting"&&<section className="completion" role="status"><div className="completion-mark" aria-hidden="true">↗</div><h1>{copy.saving}</h1><p>{copy.wait}</p></section>}
  </div></main>;
}
