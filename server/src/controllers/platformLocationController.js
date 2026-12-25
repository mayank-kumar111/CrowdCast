'use strict';

const { validationResult } = require('express-validator');
const { db } = require('../db/platformPool');
const service = require('../services/platformLocationService');
const verifier = require('../services/platformOrganizationVerifier');
const providerOps = require('../services/platformProviderService');
const { asyncHandler } = require('../utils/asyncHandler');

const getPlatformIdentity = (req, res) => res.json({
  success: true, data: { role: 'platform_admin', user_id: req.clerkAuth.userId },
});

const listLocations = asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(422).json({ success: false, message: 'Invalid pagination.' });

  const { locations, pagination } = await service.listLocations(db, {
    page: Number(req.query.page ?? 1), limit: Number(req.query.limit ?? 25), state: req.query.state ?? null,
  });
  res.json({ success: true, data: locations, pagination });
});

const createLocation = asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    // Return field names and messages, never echo the submitted values.
    return res.status(422).json({
      success: false,
      errors: errors.array().map(({ path, msg }) => ({ path, msg })),
    });
  }

  const { slug, name, city, countryCode } = req.body;
  const location = await service.createDraftLocation(db, { slug, name, city, countryCode }, req.clerkAuth.userId);
  if (!location) return res.status(409).json({ success: false, message: 'Location slug already exists.' });
  res.status(201).json({ success: true, data: location });
});

const getSummary = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { ...await service.getSummary(db),
    verification_enabled: verifier.verificationEnabled(), provider_operations_enabled: await providerOps.configurationReady() } });
});

const listAudit = asyncHandler(async (req, res) => {
  if (!validationResult(req).isEmpty()) return res.status(422).json({ success: false, message: 'Invalid pagination.' });
  const { events, pagination } = await service.listAudit(db, { page: Number(req.query.page ?? 1), limit: Number(req.query.limit ?? 25) });
  res.json({ success: true, data: events, pagination });
});

function validInput(req, res) {
  if (validationResult(req).isEmpty()) return true;
  res.status(422).json({ success: false, message: 'Invalid location or request body.' });
  return false;
}

const verifyOrganization = asyncHandler(async (req, res) => {
  if (!validInput(req, res)) return;
  const data = await service.verifyCandidate(db, req.params.id, req.body.organizationId, req.clerkAuth.userId, verifier.verifyOrganization);
  res.json({ success: true, data });
});

const setSuspended = suspended => asyncHandler(async (req, res) => {
  if (!validInput(req, res)) return;
  const data = await service.setSuspended(req.params.id, suspended, req.clerkAuth.userId);
  res.json({ success: true, data });
});

const previewStaffInvitation = asyncHandler(async (req, res) => {
  if (!validInput(req, res)) return;
  const data = await service.previewStaffInvitation(req.params.id, req.clerkAuth.userId);
  res.json({ success: true, data });
});

const listProviderOperations = asyncHandler(async (req,res)=>{
  if(!validInput(req,res)) return;
  const {operations,pagination,eligibility}=await providerOps.listOperations(req.params.id,{page:Number(req.query.page??1),limit:Number(req.query.limit??25)});
  res.json({success:true,data:operations,pagination,eligibility});
});
const startProviderOperation = kind => asyncHandler(async (req,res)=>{
  if(!validInput(req,res)) return;
  const data=await providerOps.start(req.params.id,req.clerkAuth.userId,kind,req.body.email);
  res.json({success:true,data});
});
const reconcileProviderOperation = asyncHandler(async (req,res)=>{
  if(!validInput(req,res)) return;
  const data=await providerOps.reconcile(req.params.id,req.params.operationId,req.clerkAuth.userId,req.body?.providerId);
  res.json({success:true,data});
});
const revokeProviderInvitation = asyncHandler(async (req,res)=>{
  if(!validInput(req,res)) return;
  const data=await providerOps.revoke(req.params.id,req.params.operationId,req.clerkAuth.userId);
  res.json({success:true,data});
});

module.exports = { listProviderOperations, startProviderOperation, reconcileProviderOperation, revokeProviderInvitation, getPlatformIdentity, listLocations, createLocation, getSummary, listAudit,
  verifyOrganization, suspend: setSuspended(true), resume: setSuspended(false), previewStaffInvitation };
