import assert from 'node:assert/strict'
import {
  addWorkoutDays, copyDay, equipmentOf, loadLibrary, moveLift, newLift, planChanges, previousEfforts,
  progressLoads, rowError, summarizeDay, templateDay, templateRows, withRows,
} from '../src/lib/workout-builder.ts'

const squat={id:'a',name:'Squat',muscles:['Quads','Glutes'],equipment_list:['Barbell']}
const row={id:'b',name:'Row',muscles:['Back']}
const plank={id:'c',name:'Plank',muscles:['Core'],is_timed:true,default_duration_seconds:45}
const library=[squat,row,plank]
const map=new Map(library.map(ex=>[ex.id,ex]))
assert.deepEqual(equipmentOf(squat),['barbell'])
assert.equal(newLift(plank).duration_seconds,45)
const first={...newLift(squat),target_weight:'155 lbs',tempo:'3-1-1-0',rpe:'8',reps:'5',rest_seconds:0,superset_group:'A'}
const second={...newLift(row),superset_group:'A'}
const third=newLift(plank,'finisher')
const a=withRows(templateDay({title:'Legs'},library),[first,second,third],{A:'superset'})
const b=withRows(templateDay({title:'Upper'},library,1,1),[{...newLift(row),superset_group:'A'}],{A:'circuit'})
const idle=templateDay({title:'Later'},library,1,2)
const moved=moveLift([a,b,idle],a.id,second.id,b.id)
assert.deepEqual(moved[0].block_exercises.map(x=>x.id),[third.id])
assert.deepEqual(moved[1].block_exercises.map(x=>x.superset_group),['A','B','B'])
assert.deepEqual(moved[1].group_types,{A:'circuit',B:'superset'})
assert.deepEqual(moved[0].group_types,{})
assert.equal(a.block_exercises.length,3)
assert.deepEqual(moveLift([a],a.id,first.id,a.id,second.id)[0].block_exercises.map(x=>x.id),[second.id,first.id,third.id])
assert.deepEqual(moveLift([a],a.id,first.id,a.id,third.id)[0].block_exercises.map(x=>x.id),[third.id,first.id,second.id])
const delta=planChanges([a,b,idle],moved)
assert.equal(delta.p_before.length,2)
assert.equal(delta.p_after.length,2)
assert.ok(!('exercise' in delta.p_after[1].block_exercises[0]))
assert.deepEqual(delta.p_after[1].block_exercises.map(e=>e.order_index),[0,1,2])
assert.deepEqual(planChanges([a],[structuredClone(a)]),{p_before:[],p_after:[]})
assert.equal(planChanges([a],[]).p_before.length,1)
const slot={...newLift(row),exercise_id:null,is_open_slot:true,slot_constraint:'Back movement',slot_filter_type:'muscle',slot_filter_value:'Back'}
const rows=templateRows(withRows(a,[...a.block_exercises,slot]))
assert.equal(rows[0].rest_seconds,0)
assert.equal(rows[0].group_type,'superset')
assert.equal(rows[0].tempo,'3-1-1-0')
assert.equal(rows[0].rpe,'8')
assert.deepEqual(templateRows(templateDay({title:'Example',workout_template_exercises:[...rows].reverse()},library)),rows)
const existing={...a,day_of_week:'Mon',description:'Strength'}
const busy={...b,day_of_week:'Fri',order_index:3}
const repeat=addWorkoutDays([existing,busy],existing,1,['Fri','Wed','Wed','Mon'])
assert.deepEqual(repeat.map(d=>[d.day_of_week,d.order_index]),[['Wed',4],['Fri',5]])
assert.equal(new Set([existing,...repeat].map(d=>d.id)).size,3)
assert.equal(new Set([existing,...repeat].flatMap(d=>d.block_exercises.map(r=>r.id))).size,9)
for(const copy of repeat)assert.deepEqual(templateRows(copy),templateRows(existing))
repeat[0].block_exercises[0].sets=7
repeat[0].group_types.A='triset'
assert.equal(existing.block_exercises[0].sets,3)
assert.equal(repeat[1].group_types.A,'superset')
assert.equal(existing.group_types.A,'superset')
assert.equal(addWorkoutDays([existing],existing,1,[])[0].day_of_week,null)
const otherWeek={...busy,week_number:2,description:'Recovery'}
const across=addWorkoutDays([existing,otherWeek],existing,2,['Mon'])
assert.equal(across[0].day_of_week,'Mon')
assert.equal(across[0].description,'Recovery')
const fromLibrary=addWorkoutDays([],templateDay({title:'Strength',workout_template_exercises:rows},library),1,['Mon','Wed','Fri'])
assert.equal(fromLibrary.length,3)
assert.deepEqual(templateRows(fromLibrary[2]),rows)
const append=planChanges([existing,busy],[existing,busy,...repeat])
assert.equal(append.p_before.length,0)
assert.equal(append.p_after.length,2)
assert.deepEqual(planChanges([existing,busy,...repeat],[existing,busy,repeat[1]]).p_before.map(d=>d.id),[repeat[0].id])
assert.equal(rowError(a),'')
assert.ok(rowError(withRows(a,[{...third,duration_seconds:0}])))
assert.ok(rowError(withRows(a,[{...first,sets:1.5}])))
const summary=summarizeDay(a,map)
assert.equal(summary.sets,9)
assert.equal(summary.minutes,Math.ceil((3*5*5+3*9*3+3*45+2*90+2*90+2*45)/60))
assert.deepEqual(Object.fromEntries(summary.muscles),{Quads:3,Glutes:3,Back:3,Core:3})
const week2=copyDay(a,2,0)
assert.notEqual(a.id,week2.id)
assert.notEqual(a.block_exercises[0].id,week2.block_exercises[0].id)
const raised=progressLoads([a,week2,copyDay(a,3,0)],5,'lbs','main')
assert.equal(raised.touched,2)
assert.deepEqual(raised.next.map(day=>day.block_exercises[0].target_weight),['155 lbs','160 lbs','165 lbs'])
for(const load of ['60 kg','75%','RPE 7','bodyweight','']){
  const day=withRows(a,[{...first,target_weight:load}])
  assert.equal(progressLoads([day,copyDay(day,2,0)],5,'lbs','all').touched,0)
}
const kgDay=withRows(a,[{...first,target_weight:'60',weight_unit:'kg'}])
const kgWeeks=[kgDay,copyDay(kgDay,2,0)]
assert.equal(progressLoads(kgWeeks,5,'lbs','all').touched,0)
assert.equal(progressLoads(kgWeeks,5,'%','all').next[1].block_exercises[0].target_weight,'63')
const history=previousEfforts([
  {completed_at:'Today',session_exercises:[{exercise_id:'a',exercise_sets:[{is_warmup:true,reps_completed:5},{skipped:true,reps_completed:5}]}]},
  {completed_at:'Yesterday',session_exercises:[{exercise_id:'a',exercise_sets:[{reps_completed:4,weight_value:155,weight_unit:'lb'}]}]},
])
assert.deepEqual(history.get('a'),{date:'Yesterday',sets:['155 lb × 4 reps']})
const db={from(){return this},select(){return this},order(){return this},range(start){return {data:start?library:Array(1000).fill(squat)}}}
assert.equal((await loadLibrary(db)).length,1003)
console.log('Workout builder checks passed')
