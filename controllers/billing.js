// const Bill = require('../models/Bill');
// const Payment = require('../models/Payment');
// const ProcedureSchedule = require('../models/ProcedureSchedule');
// const ManualChargeItem = require('../models/ManualChargeItem');

// exports.createBill = async (req, res) => {
//   try {
//     const { patient_id_ref,ipd_admission_id_ref, items, generated_by_user_id } = req.body;
//     if (!patient_id_ref || !items || !generated_by_user_id  || !ipd_admission_id_ref) {
//       return res.status(400).json({ message: 'Required fields missing.' });
//     }

//     let total = 0, processed = [],billedProcedureIds = [];

//     for (const it of items) {
//       const { item_type, item_source_id, description, quantity } = it;
//       if (!item_type || !quantity || quantity <= 0) {
//         return res.status(400).json({ message: 'Invalid item details.' });
//       }

//       let unit_price, desc;
//       if (item_source_id){
//         if (item_type === 'ProcedureSchedule') {
//           const ps = await ProcedureSchedule.findById(item_source_id).populate('procedureId');
//           if (!ps) return res.status(404).json({ message: 'Scheduled procedure not found.' });
//           if (ps.isBilled) return res.status(400).json({ message: 'This procedure has already been billed.' });
//           unit_price = ps.procedureId.cost;
//           desc = `Scheduled ${ps.procedureType} - ${ps.procedureId.name}`;
//           billedProcedureIds.push(ps._id);
//         } else {
//           const m = await ManualChargeItem.findById(item_source_id);
//           if (!m) return res.status(404).json({ message: 'Manual charge item not found.' });
//           unit_price = m.defaultPrice;
//           desc = m.itemName;
//         }
//       } else {
//         if (!it.unit_price || it.unit_price <= 0) return res.status(400).json({ message: 'Unit price must be greater than zero for manual charges.' });
//         unit_price = it.unit_price;
//         desc = description || 'Custom charge';
//       }

//       const sub_total = unit_price * quantity;
//       total += sub_total;

//       processed.push({
//         item_type,
//         item_source_id,
//         description: desc,
//         quantity,
//         unit_price,
//         sub_total
//       });
//     }

//     const bill = new Bill({
//       patient_id_ref,ipd_admission_id_ref,
//       items: processed, total_amount: total,
//       balance_due: total, generated_by_user_id
//     });
//     await bill.save();

//     if (billedProcedureIds.length > 0) {
//       await ProcedureSchedule.updateMany(
//         { _id: { $in: billedProcedureIds } },
//         { isBilled: true }
//       );
//     }
//     res.status(201).json({ message: 'Bill created.', bill });
//   } catch (err) {
//     console.error(err);
//     res.status(500).json({ message: 'Server error.' });
//   }
// };

// exports.getBillById = async (req, res) => {
//   try {
//     const bill = await Bill
//       .findById(req.params.id)
//      .populate({
//         path: 'patient_id_ref',
//         select: 'fullName' 
//       })
//       .populate({
//         path: 'generated_by_user_id',
//         select: 'name' 
//       })
//       .populate('patient_id_ref  ipd_admission_id_ref generated_by_user_id');
//     if (!bill) return res.status(404).json({ message: 'Bill not found.' });
//     res.json({ bill });
//   } catch (err) {
//     console.error(err);
//     res.status(500).json({ message: 'Server error.' });
//   }
// };

// exports.getBillsByPatient = async (req, res) => {
//   try {
//     const bills = await Bill.find({ patient_id_ref: req.params.patientId }).sort({ bill_date: -1 });
//     res.json({ bills });
//   } catch (err) {
//     console.error(err);
//     res.status(500).json({ message: 'Server error.' });
//   }
// };

// exports.addPaymentToBill = async (req, res) => {
//   try {
//     const { bill_id_ref, amount_paid, payment_method, external_reference_number, received_by_user_id_ref } = req.body;
//     if (!bill_id_ref || amount_paid === undefined || !payment_method || !received_by_user_id_ref)
//        {
//       return res.status(400).json({ message: 'Missing payment info.' });
//     }

//     const bill = await Bill.findById(bill_id_ref);
//     if (!bill) return res.status(404).json({ message: 'Bill not found.' });

//     bill.amount_paid += amount_paid;
//     bill.balance_due = bill.total_amount - bill.amount_paid;
//     if(bill.amount_paid>=bill.total_amount) bill.amount_paid = bill.total_amount;
//     bill.payment_status = bill.amount_paid == bill.total_amount ? 'Paid' : 'Partial';
//     await bill.save();

//     const payment = new Payment({
//       bill_id_ref, amount_paid, payment_method,
//       external_reference_number,
//        received_by_user_id_ref
//     });
//     await payment.save();
//     await payment.populate('received_by_user_id_ref', 'name role');
//     res.status(201).json({ message: 'Payment recorded.', payment, updatedBill: bill });
//   } catch (err) {
//     console.error(err);
//     res.status(500).json({ message: 'Server error.' });
//   }
// };

// exports.getPaymentsForBill = async (req, res) => {
//   try {
//     const payments = await Payment
//       .find({ bill_id_ref: req.params.billId })
//       .populate('received_by_user_id_ref', 'name role');
//     res.json({ payments });
//   } catch (err) {
//     console.error(err);
//     res.status(500).json({ message: 'Server error.' });
//   }
// };
// // GET /api/billing/pending-patients
// // returns list of patients with bills that are not fully paid
// exports.getPendingBillPatients = async (req, res) => {
//   try {
//     const bills = await Bill.find({
//       payment_status: { $in: ["Pending", "Partial"] }
//     }).populate("patient_id_ref", "fullName");

//     // get unique patients from these bills
//     const uniquePatients = [...new Map(
//       bills.map(b => [b.patient_id_ref._id.toString(), b.patient_id_ref])
//     ).values()];

//     res.json({ patients: uniquePatients });
//   } catch (err) {
//     console.error(err);
//     res.status(500).json({ message: "Server error." });
//   }
// };


// const Bill = require('../models/Bill');
// const Payment = require('../models/Payment');
// const ProcedureSchedule = require('../models/ProcedureSchedule');
// const ManualChargeItem = require('../models/ManualChargeItem');
// const Sonography = require('../models/Sonography');

// const OPDConsultation = require('../models/OPDConsultation');

// exports.createBill = async (req, res) => {
//   try {

//     const { patient_id_ref, ipd_admission_id_ref, visit_id_ref, items, generated_by_user_id } = req.body;

// if (!patient_id_ref || !items || !generated_by_user_id) {
//   return res.status(400).json({ message: 'Required fields missing.' });
// }

// // ✅ At least one must exist
// if (!ipd_admission_id_ref && !visit_id_ref) {
//   return res.status(400).json({ message: 'Either IPD or OPD (visit) required.' });
// }


//     // const { patient_id_ref,ipd_admission_id_ref, items, generated_by_user_id } = req.body;
//     // if (!patient_id_ref || !items || !generated_by_user_id  || !ipd_admission_id_ref) {
//     //   return res.status(400).json({ message: 'Required fields missing.' });
//     // }

//     let total = 0, processed = [],billedSonographyIds = [],billedProcedureIds = [];

//     for (const it of items) {
//       const { item_type, item_source_id, description, quantity } = it;
//       if (!item_type || !quantity || quantity <= 0) {
//         return res.status(400).json({ message: 'Invalid item details.' });
//       }

//       let unit_price, desc;
//       if (item_source_id){
//         if (item_type === 'ProcedureSchedule') {
//           const ps = await ProcedureSchedule.findById(item_source_id).populate('procedureId');
//           if (!ps) return res.status(404).json({ message: 'Scheduled procedure not found.' });
//           if (ps.isBilled) return res.status(400).json({ message: 'This procedure has already been billed.' });
//           unit_price = ps.procedureId.cost;
//           desc = `Scheduled ${ps.procedureType} - ${ps.procedureId.name}`;
//           billedProcedureIds.push(ps._id);
//         } 
        
//    else if (item_type === 'OPDConsultation') {

//   const opd = await OPDConsultation
//     .findById(item_source_id)
//     .populate({
//       path: 'doctorId',
//       populate: {
//         path: 'userId',
//         select: 'name'
//       }
//     });

//   if (!opd) {
//     return res
//       .status(404)
//       .json({ message: 'OPD Consultation not found.' });
//   }

//   unit_price = 300;
//   desc =
//     `OPD Consultation - ${
//       opd.doctorId?.userId?.name || ''
//     }`;
// }
   
// //    else if (item_type === 'OPDConsultation') {
// //   const opd = await OPDConsultation.findById(item_source_id);

// //   if (!opd) return res.status(404).json({ message: 'OPD not found.' });

// //   unit_price = 300; // ya dynamic consultation fee
// //   desc = `OPD Consultation`;
// // }
   
   
   
   
//         else if (item_type === 'Sonography') {
//   const scan = await Sonography.findById(item_source_id).populate('patientId');

//   if (!scan) {
//     return res.status(404).json({ message: 'Sonography not found.' });
//   }

//   if (scan.isBilled) {
//     return res.status(400).json({ message: 'This scan already billed.' });
//   }

//   unit_price = scan.cost || 0;
//   desc = `Sonography - ${scan.scanType}`;

//   // mark later
//   billedProcedureIds.push(scan._id);
// }












//         else {
//           const m = await ManualChargeItem.findById(item_source_id);
//           if (!m) return res.status(404).json({ message: 'Manual charge item not found.' });
//           unit_price = m.defaultPrice;
//           desc = m.itemName;
//         }
//       } else {
//         if (!it.unit_price || it.unit_price <= 0) return res.status(400).json({ message: 'Unit price must be greater than zero for manual charges.' });
//         unit_price = it.unit_price;
//         desc = description || 'Custom charge';
//       }

//       const sub_total = unit_price * quantity;
//       total += sub_total;

//       processed.push({
//         item_type,
//         item_source_id,
//         description: desc,
//         quantity,
//         unit_price,
//         sub_total
//       });
//     }

//     const bill = new Bill({
//       patient_id_ref,
//       // ipd_admission_id_ref,

//       ipd_admission_id_ref: ipd_admission_id_ref || null,
//       visit_id_ref: visit_id_ref || null,


//       items: processed, total_amount: total,
//       balance_due: total, generated_by_user_id
//     });
//     await bill.save();

//     if (billedProcedureIds.length > 0) {
//       await ProcedureSchedule.updateMany(
//         { _id: { $in: billedProcedureIds } },
//         { isBilled: true }
//       );
//     }
//     res.status(201).json({ message: 'Bill created.', bill });
//   } catch (err) {
//     console.error(err);
//     res.status(500).json({ message: 'Server error.' });
//   }
// };

// exports.getBillById = async (req, res) => {
//   try {
//     const bill = await Bill
//       .findById(req.params.id)
//      .populate({
//         path: 'patient_id_ref',
//         select: 'fullName' 
//       })
//       .populate({
//         path: 'generated_by_user_id',
//         select: 'name' 
//       })
//       .populate('patient_id_ref  ipd_admission_id_ref generated_by_user_id');
//     if (!bill) return res.status(404).json({ message: 'Bill not found.' });
//     res.json({ bill });
//   } catch (err) {
//     console.error(err);
//     res.status(500).json({ message: 'Server error.' });
//   }
// };

// exports.getBillsByPatient = async (req, res) => {
//   try {
//     const bills = await Bill.find({ patient_id_ref: req.params.patientId }).sort({ bill_date: -1 });
//     res.json({ bills });
//   } catch (err) {
//     console.error(err);
//     res.status(500).json({ message: 'Server error.' });
//   }
// };

// exports.addPaymentToBill = async (req, res) => {
//   try {
//     const { bill_id_ref, amount_paid, payment_method, external_reference_number, received_by_user_id_ref } = req.body;
//     if (!bill_id_ref || amount_paid === undefined || !payment_method || !received_by_user_id_ref) {
//       return res.status(400).json({ message: 'Missing payment info.' });
//     }

//     const bill = await Bill.findById(bill_id_ref);
//     if (!bill) return res.status(404).json({ message: 'Bill not found.' });

//     bill.amount_paid += amount_paid;
//     bill.balance_due = bill.total_amount - bill.amount_paid;
//     if(bill.amount_paid>=bill.total_amount) bill.amount_paid = bill.total_amount;
//     bill.payment_status = bill.amount_paid == bill.total_amount ? 'Paid' : 'Partial';
//     await bill.save();

//     const payment = new Payment({
//       bill_id_ref, amount_paid, payment_method,
//       external_reference_number,
//        received_by_user_id_ref
//     });
//     await payment.save();
//     await payment.populate('received_by_user_id_ref', 'name role');
//     res.status(201).json({ message: 'Payment recorded.', payment, updatedBill: bill });
//   } catch (err) {
//     console.error(err);
//     res.status(500).json({ message: 'Server error.' });
//   }
// };

// exports.getPaymentsForBill = async (req, res) => {
//   try {
//     const payments = await Payment
//       .find({ bill_id_ref: req.params.billId })
//       .populate('received_by_user_id_ref', 'name role');
//     res.json({ payments });
//   } catch (err) {
//     console.error(err);
//     res.status(500).json({ message: 'Server error.' });
//   }
// };
// // GET /api/billing/pending-patients
// // returns list of patients with bills that are not fully paid
// exports.getPendingBillPatients = async (req, res) => {
//   try {
//     const bills = await Bill.find({
//       payment_status: { $in: ["Pending", "Partial"] }
//     }).populate("patient_id_ref", "fullName");

//     // get unique patients from these bills
//     const uniquePatients = [...new Map(
//       bills.map(b => [b.patient_id_ref._id.toString(), b.patient_id_ref])
//     ).values()];

//     res.json({ patients: uniquePatients });
//   } catch (err) {
//     console.error(err);
//     res.status(500).json({ message: "Server error." });
//   }
// };



const Bill = require('../models/Bill');
const Payment = require('../models/Payment');
const ProcedureSchedule = require('../models/ProcedureSchedule');
const ManualChargeItem = require('../models/ManualChargeItem');
const Sonography = require('../models/Sonography');
const OPDConsultation = require('../models/OPDConsultation');
const IPDAdmission = require('../models/IPDAdmission');
const Ward = require('../models/Ward');
const Patient = require('../models/Patient');
const User = require('../models/User');
const generateBillId = async () => {

  const currentYear = new Date().getFullYear();

  const lastBill = await Bill.findOne({
    billId: {
      $regex: `^BILL${currentYear}`
    }
  }).sort({ createdAt: -1 });

  let nextNumber = 1;

  if (lastBill?.billId) {

    const lastNumber =
      parseInt(
        lastBill.billId.slice(-4)
      );

    nextNumber = lastNumber + 1;
  }

  return `BILL${currentYear}${String(nextNumber).padStart(4, '0')}`;
};
exports.createBillWithPayment = async (req, res) => {

  try {

let {
  patient_id_ref,
  ipd_admission_id_ref,
  visit_id_ref,
  items,
 generated_by_user_id,

  // PAYMENT
  amount_paid,
  payment_method,
  external_reference_number,
  received_by_user_id_ref,

  // dischargePatient,

  // // ✅ ADD THIS
  // discharge_date

} = req.body;

    // ================= VALIDATION =================

    if (
      !patient_id_ref ||
      !items ||
      !generated_by_user_id
    ) {

      return res.status(400).json({
        message: 'Required fields missing.'
      });
    }

    if (
      amount_paid === undefined ||
      !payment_method ||
      !received_by_user_id_ref
    ) {

      return res.status(400).json({
        message: 'Payment info missing.'
      });
    }

    // ================= VARIABLES =================

    let total = 0;

    let processed = [];

    let billedProcedureIds = [];

    let billedSonographyIds = [];

    let billedConsultationIds = [];

    // ================= ITEMS LOOP =================

    for (const it of items) {

      const {
        item_type,
        item_source_id,
        description,
        quantity
      } = it;

      if (
        !item_type ||
        !quantity ||
        quantity <= 0
      ) {

        return res.status(400).json({
          message: 'Invalid item details.'
        });
      }

      let unit_price;

      let desc;

      // ================= EXISTING ITEM =================

      if (item_source_id) {

        // ================= PROCEDURE =================

        if (
          item_type === 'ProcedureSchedule'
        ) {

          const ps =
            await ProcedureSchedule
              .findById(item_source_id)
              .populate('procedureId');

          if (!ps) {

            return res.status(404).json({
              message:
                'Scheduled procedure not found.'
            });
          }

          if (ps.isBilled) {

            return res.status(400).json({
              message:
                'This procedure has already been billed.'
            });
          }

          unit_price =
            ps.procedureId.cost;

          desc =
            `Scheduled ${ps.procedureType} - ${ps.procedureId.name}`;

          billedProcedureIds.push(
            ps._id
          );
        }

        // ================= OPD CONSULTATION =================

        else if (
          item_type === 'OPDConsultation'
        ) {

          const opd =
            await OPDConsultation
              .findById(item_source_id)
              .populate({
                path: 'doctorId',
                populate: {
                  path: 'userId',
                  select: 'name'
                }
              })
              .populate('visitId');

          if (!opd) {

            return res.status(404).json({
              message:
                'OPD Consultation not found.'
            });
          }

          if (opd.isBilled) {

            return res.status(400).json({
              message:
                'This consultation already billed.'
            });
          }

          unit_price = 300;

          desc =
            `OPD Consultation - ${
              opd.doctorId?.userId?.name ||
              'Doctor'
            }`;

          // AUTO SET VISIT
          if (
            !visit_id_ref &&
            opd.visitId
          ) {

            visit_id_ref =
              opd.visitId._id;
          }

          billedConsultationIds.push(
            opd._id
          );
        }

        // ================= SONOGRAPHY =================

        else if (
          item_type === 'Sonography'
        ) {

          const scan =
            await Sonography
              .findById(item_source_id)
              .populate('patientId');

          if (!scan) {

            return res.status(404).json({
              message:
                'Sonography not found.'
            });
          }

          if (scan.isBilled) {

            return res.status(400).json({
              message:
                'This scan already billed.'
            });
          }

          unit_price =
            scan.cost || 0;

          desc =
            `Sonography - ${scan.scanType}`;

          billedSonographyIds.push(
            scan._id
          );
        }

        // ================= MANUAL =================

        else {

          const m =
            await ManualChargeItem
              .findById(item_source_id);

          if (!m) {

            return res.status(404).json({
              message:
                'Manual charge item not found.'
            });
          }

          unit_price =
            m.defaultPrice;

          desc = m.itemName;
        }
      }

      // ================= OPEN / CUSTOM =================

      else {

        if (
          !it.unit_price ||
          it.unit_price <= 0
        ) {

          return res.status(400).json({
            message:
              'Unit price must be greater than zero.'
          });
        }

        unit_price =
          it.unit_price;

        desc =
          description ||
          'Custom charge';
      }

      // ================= TOTAL =================

      const sub_total =
        unit_price * quantity;

      total += sub_total;

      processed.push({

        item_type,

        item_source_id,

        description: desc,

        quantity,

        unit_price,

        sub_total
      });
    }

    // ================= FINAL VALIDATION =================

    if (
      !ipd_admission_id_ref &&
      !visit_id_ref
    ) {

      return res.status(400).json({
        message:
          'Please select OPD Visit or IPD Admission'
      });
    }

    const generatedBillId =
  await generateBillId();
    // ================= CREATE BILL =================

    const bill = new Bill({
          billId: generatedBillId,
      patient_id_ref,

      ipd_admission_id_ref:
        ipd_admission_id_ref || null,

      visit_id_ref:
        visit_id_ref || null,

      items: processed,

      total_amount: total,

      amount_paid: 0,

      balance_due: total,

      payment_status: 'Pending',

      generated_by_user_id
    });

    await bill.save();

    // ================= UPDATE PROCEDURES =================

    if (
      billedProcedureIds.length > 0
    ) {

      await ProcedureSchedule.updateMany(
        {
          _id: {
            $in: billedProcedureIds
          }
        },
        {
          isBilled: true
        }
      );
    }

    // ================= UPDATE CONSULTATIONS =================

    if (
      billedConsultationIds.length > 0
    ) {

      await OPDConsultation.updateMany(
        {
          _id: {
            $in: billedConsultationIds
          }
        },
        {
          isBilled: true
        }
      );
    }

    // ================= UPDATE SONOGRAPHY =================

    if (
      billedSonographyIds.length > 0
    ) {

      await Sonography.updateMany(
        {
          _id: {
            $in: billedSonographyIds
          }
        },
        {
          isBilled: true
        }
      );
    }

    // ================= PAYMENT =================

    let paidAmount =
      Number(amount_paid);

    if (
      paidAmount >
      bill.total_amount
    ) {

      paidAmount =
        bill.total_amount;
    }

    bill.amount_paid =
      paidAmount;

    bill.balance_due =
      bill.total_amount -
      paidAmount;

    bill.payment_status =
      paidAmount === bill.total_amount
        ? 'Paid'
        : paidAmount > 0
          ? 'Partial'
          : 'Pending';

    await bill.save();

    // ================= CREATE PAYMENT =================

    const payment =
      new Payment({

        bill_id_ref:
          bill._id,

        amount_paid:
          paidAmount,

        payment_method,

        external_reference_number,

        received_by_user_id_ref
      });

    await payment.save();

    await payment.populate(
      'received_by_user_id_ref',
      'name role'
    );
    const populatedPayment =
  await Payment.findById(
    payment._id
  ).populate(
    'received_by_user_id_ref',
    'name role'
  );


    
      // ================= AUTO DISCHARGE =================

// ================= AUTO DISCHARGE =================

// ================= AUTO DISCHARGE =================

// if (
//   dischargePatient &&
//   ipd_admission_id_ref
// ) {

//   // ✅ UPDATE IPD ADMISSION
//   await IPDAdmission.findByIdAndUpdate(

//     ipd_admission_id_ref,

//     {
//       status: 'Discharged',

//       actualDischargeDate:
//         discharge_date || new Date()
//     }

//   );

//   // ✅ UPDATE PATIENT STATUS
//  await Patient.findByIdAndUpdate(
//   patient_id_ref,
//   {
//     status: "Discharged",
//     patientType: "Discharged"
//   },
//   { new: true }
// );
// }
const generatedByUser =
  await User.findById(
    generated_by_user_id
  ).select('name role');
    res.status(201).json({

      message:
        'Bill + Payment created successfully.',

      bill,

      payment,

  payment: populatedPayment,
    });

  } catch (err) {

    console.error(err);

    res.status(500).json({
      message: 'Server error.'
    });
  }
};

exports.getBillById = async (req, res) => {
  try {

    const bill = await Bill
  .findOne({
    billId: req.params.id
  })
      .populate({
        path: 'patient_id_ref',
        select: 'fullName'
      })
      .populate({
        path: 'generated_by_user_id',
        select: 'name'
      })
      .populate(
        'patient_id_ref ipd_admission_id_ref generated_by_user_id visit_id_ref'
      );

    if (!bill) {
      return res.status(404).json({
        message: 'Bill not found.'
      });
    }

    res.json({
      bill
    });

  } catch (err) {
    console.error(err);
    res.status(500).json({
      message: 'Server error.'
    });
  }
};

exports.getBillsByPatient = async (req, res) => {
  try {

    const bills = await Bill
      .find({
        patient_id_ref: req.params.patientId
      })
      .sort({
        bill_date: -1
      });

    res.json({
      bills
    });

  } catch (err) {
    console.error(err);
    res.status(500).json({
      message: 'Server error.'
    });
  }
};
exports.updateBill = async (req, res) => {
  try {

    const { id } = req.params;

    const updatedBill =
      await Bill.findByIdAndUpdate(
        id,
        req.body,
        {
          new: true,
          runValidators: true
        }
      );

    if (!updatedBill) {
      return res.status(404).json({
        message: "Bill not found"
      });
    }

    res.status(200).json({
      message: "Bill updated successfully",
      bill: updatedBill
    });

  } catch (error) {

    console.error(error);

    res.status(500).json({
      message: "Server error"
    });

  }
};
exports.deleteBill = async (req, res) => {
  try {

    const { id } = req.params;

    const deletedBill =
      await Bill.findByIdAndDelete(id);

    if (!deletedBill) {
      return res.status(404).json({
        message: "Bill not found"
      });
    }

    res.status(200).json({
      message: "Bill deleted successfully"
    });

  } catch (error) {

    console.error(error);

    res.status(500).json({
      message: "Server error"
    });

  }
};
// exports.addPaymentToBill = async (req, res) => {
//   try {

//     const {
//       bill_id_ref,
//       amount_paid,
//       payment_method,
//       external_reference_number,
//       received_by_user_id_ref
//     } = req.body;

//     if (
//       !bill_id_ref ||
//       amount_paid === undefined ||
//       !payment_method ||
//       !received_by_user_id_ref
//     ) {
//       return res.status(400).json({
//         message: 'Missing payment info.'
//       });
//     }

//     const bill = await Bill.findById(bill_id_ref);

//     if (!bill) {
//       return res.status(404).json({
//         message: 'Bill not found.'
//       });
//     }

//     bill.amount_paid += amount_paid;

//     if (bill.amount_paid >= bill.total_amount) {
//       bill.amount_paid = bill.total_amount;
//     }

//     bill.balance_due =
//       bill.total_amount - bill.amount_paid;

//     bill.payment_status =
//       bill.amount_paid === bill.total_amount
//         ? 'Paid'
//         : 'Partial';

//     await bill.save();

//     const payment = new Payment({
//       bill_id_ref,
//       amount_paid,
//       payment_method,
//       external_reference_number,
//       received_by_user_id_ref
//     });

//     await payment.save();

//     await payment.populate(
//       'received_by_user_id_ref',
//       'name role'
//     );

//     res.status(201).json({
//       message: 'Payment recorded.',
//       payment,
//       updatedBill: bill
//     });

//   } catch (err) {
//     console.error(err);
//     res.status(500).json({
//       message: 'Server error.'
//     });
//   }
// };
// UPDATE PAYMENT
exports.updatePayment = async (req, res) => {
  try {
    const { id } = req.params;

    const updatedPayment = await Payment.findByIdAndUpdate(
      id,
      req.body,
      { new: true }
    );

    if (!updatedPayment) {
      return res.status(404).json({
        message: "Payment not found"
      });
    }

    res.status(200).json({
      message: "Payment updated successfully",
      payment: updatedPayment
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      message: "Server error"
    });
  }
};

// DELETE PAYMENT
exports.deletePayment = async (req, res) => {
  try {
    const { id } = req.params;

    const deleted = await Payment.findByIdAndDelete(id);

    if (!deleted) {
      return res.status(404).json({
        message: "Payment not found"
      });
    }

    res.status(200).json({
      message: "Payment deleted successfully"
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      message: "Server error"
    });
  }
};
exports.getPaymentsForBill = async (req, res) => {
  try {

    const payments = await Payment
      .find({
        bill_id_ref: req.params.billId
      })
      .populate(
        'received_by_user_id_ref',
        'name role'
      );

    res.json({
      payments
    });

  } catch (err) {
    console.error(err);
    res.status(500).json({
      message: 'Server error.'
    });
  }
};

exports.getPendingBillPatients = async (req, res) => {
  try {

    const bills = await Bill.find({
      payment_status: {
        $in: ['Pending', 'Partial']
      }
    }).populate(
      'patient_id_ref',
      'fullName'
    );

    const uniquePatients = [
      ...new Map(
        bills.map(b => [
          b.patient_id_ref._id.toString(),
          b.patient_id_ref
        ])
      ).values()
    ];

    res.json({
      patients: uniquePatients
    });

  } catch (err) {
    console.error(err);
    res.status(500).json({
      message: 'Server error.'
    });
  }
};